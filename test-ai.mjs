// Test offline del motore AI (nessuna chiamata di rete, nessun costo).
//   node test-ai.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { frasiPertinenti, aiFieldOk, chatUrl, providerChain, anyProviderUsable, TRANSPORTS } from './core/ai.mjs';
import { loadAiConfig, AI_MODELS, DEEPSEEK_MODELS, OLLAMA_DEFAULT_URL, DEEPSEEK_DEFAULT_URL, CODEX_MODELS, codexAuthInfo } from './core/ai-config.mjs';
import { resolveCodexBin, resetCodexBinCache, parseJsonLoose, materializeImages } from './core/ai-codex.mjs';

let ok = 0, ko = 0;
const check = (name, cond, detail = '') => {
  if (cond) { ok++; console.log(`  OK   ${name}`); }
  else { ko++; console.log(`  FAIL ${name} ${detail}`); }
};

console.log('— Prompt minimale: solo frasi pertinenti —');
const ad = {
  titolo: 'Bilocale via Mazzini',
  descrizione: 'Zona comoda ai servizi. Vicino alla fermata del bus 14. Privato affitta bilocale arredato, no agenzie. Il quartiere è servito da scuole e negozi. Canone 800 euro. Parcheggio facile nelle vie limitrofe.',
};
const f = frasiPertinenti(ad, [/privat/i, /agenz/i]);
check('estrae la frase sul venditore', /Privato affitta/.test(f), f);
check('scarta le frasi irrilevanti', !/fermata del bus|Parcheggio facile/.test(f), f);
check('prompt bounded ≤ 700 chars', f.length <= 700, String(f.length));
const fAll = frasiPertinenti({ titolo: 'Casa', descrizione: 'Testo senza indizi sul venditore whatsoever.' }, [/privat/i]);
check('fallback bounded quando nessun match', fAll.length > 0 && fAll.length <= 700, fAll);

console.log('— Confidence fail-closed —');
const cfg = { minConfidence: 0.8 };
check('conf 0.95 accetta', aiFieldOk({ confidence: 0.95 }, cfg));
check('conf 0.6 rifiuta', !aiFieldOk({ confidence: 0.6 }, cfg));
check('conf assente rifiuta', !aiFieldOk({ data: {} }, cfg));
check('result assente rifiuta', !aiFieldOk(null, cfg));

console.log('— Modello parametrico —');
const cFlash = loadAiConfig({ model: 'qwen3.8-flash' });
check('override --model rispettato', cFlash.model === 'qwen3.8-flash');
const cMax = loadAiConfig({ model: 'qwen4-max-preview' });
check('switch a qwen4-max-preview', cMax.model === 'qwen4-max-preview');
check('lista modelli include ECO e preview', AI_MODELS.includes('qwen3.8-flash') && AI_MODELS.includes('qwen4-max-preview'));
check('nessuna API key nel sorgente del config', !/api_key\s*[:=]\s*['"][A-Za-z0-9]{8,}/.test((await import('node:fs')).readFileSync('core/ai-config.mjs', 'utf8')));

console.log('— Provider Ollama locale (parametrico) —');
const cOll = loadAiConfig({ provider: 'ollama', model: 'qwen3.5:4b' });
check('provider ollama: modello locale rispettato', cOll.provider === 'ollama' && cOll.model === 'qwen3.5:4b');
check('provider ollama: baseUrl locale di default', cOll.baseUrl === OLLAMA_DEFAULT_URL);
check('provider ollama: nessuna key richiesta, enabled', cOll.apiKey === '' && cOll.enabled === true);
check('URL chat ollama = /v1/chat/completions', chatUrl(cOll) === 'http://localhost:11434/v1/chat/completions', chatUrl(cOll));
const cTpUrl = chatUrl({ provider: 'token-plan', baseUrl: 'https://token-plan.example.com' });
check('URL chat token-plan = compatible-mode', cTpUrl === 'https://token-plan.example.com/compatible-mode/v1/chat/completions', cTpUrl);
const cTpV1 = chatUrl({ provider: 'token-plan', baseUrl: 'https://x.example.com/v1' });
check('URL chat con /v1 esplicito non duplica', cTpV1 === 'https://x.example.com/v1/chat/completions', cTpV1);
check('switch provider back to token-plan', loadAiConfig({ provider: 'token-plan' }).provider === 'token-plan');

console.log('— Provider Deepseek diretto (key dedicata) —');
const prevKey = process.env.DEEPSEEK_API_KEY;
process.env.DEEPSEEK_API_KEY = 'test-key-not-real';
const cDs = loadAiConfig({ provider: 'deepseek' });
check('deepseek: modello default deepseek-chat', cDs.model === 'deepseek-chat');
check('deepseek: baseUrl ufficiale', cDs.baseUrl === DEEPSEEK_DEFAULT_URL);
check('deepseek: key da env dedicata, enabled', cDs.apiKey === 'test-key-not-real' && cDs.enabled);
check('deepseek: override modello reasoner', loadAiConfig({ provider: 'deepseek', model: 'deepseek-reasoner' }).model === 'deepseek-reasoner');
check('deepseek: lista modelli', DEEPSEEK_MODELS.includes('deepseek-chat') && DEEPSEEK_MODELS.includes('deepseek-reasoner'));
const dsUrl = chatUrl(cDs);
check('deepseek: URL chat compatibile', dsUrl === 'https://api.deepseek.com/chat/completions', dsUrl);
delete process.env.DEEPSEEK_API_KEY;
check('deepseek senza key: enabled dipende solo dal file home', typeof loadAiConfig({ provider: 'deepseek' }).enabled === 'boolean');
if (prevKey !== undefined) process.env.DEEPSEEK_API_KEY = prevKey;

console.log('— Provider ChatGPT via CLI Codex (D60, nessuna API key) —');
const prevBinEnv = process.env.RADAR_CODEX_BIN;
delete process.env.RADAR_AI_PROVIDER;
// Binario forzato a un percorso inesistente: il provider deve risultare NON
// utilizzabile e spiegarlo (mai throw, mai fallback silenzioso su un'API key).
process.env.RADAR_CODEX_BIN = 'C:\\percorso\\che\\non\\esiste\\codex.exe';
resetCodexBinCache();
const cNoBin = loadAiConfig({ provider: 'chatgpt' });
check('chatgpt senza binario: non enabled, nessuna API key', cNoBin.enabled === false && cNoBin.apiKey === '');
check('chatgpt senza binario: dettaglio parlante', /codex CLI non trovata/.test(cNoBin.detail || ''), cNoBin.detail);
check('chatgpt: modello default = quello di ~/.codex/config.toml', cNoBin.model === 'default');
check('chatgpt: catena di fallback verso ollama', JSON.stringify(cNoBin.fallbackProviders) === '["ollama"]', JSON.stringify(cNoBin.fallbackProviders));
check('chatgpt: tetto chiamate dedicato (plafond 5h)', cNoBin.chatgptMaxCallsPerRun === 25, String(cNoBin.chatgptMaxCallsPerRun));
check('chatgpt: nessun endpoint HTTP (chatUrl non applicabile)', cNoBin.baseUrl === '');
check('lista modelli Codex include default', CODEX_MODELS.includes('default'));

// Binario reale (se installato): enabled solo con l'autenticazione dell'abbonamento.
delete process.env.RADAR_CODEX_BIN;
resetCodexBinCache();
const realBin = resolveCodexBin();
const cReal = loadAiConfig({ provider: 'chatgpt' });
const auth = codexAuthInfo();
check('chatgpt: bin risolto se installato', realBin ? fs.existsSync(realBin) : true, String(realBin));
check('chatgpt: enabled coerente con auth_mode', cReal.enabled === Boolean(realBin) && cReal.authMode === auth.authMode, `enabled=${cReal.enabled} auth=${auth.authMode}`);
check('chatgpt: auth_info non espone segreti', Object.keys(auth).sort().join(',') === 'authMode,hasApiKey,hasTokens', Object.keys(auth).join(','));
check('chatgpt: anyProviderUsable è booleano', typeof anyProviderUsable(cReal) === 'boolean');

console.log('— Catena di fallback (transport chatgpt) —');
check('providerChain: primario + fallback', JSON.stringify(providerChain({ provider: 'chatgpt', fallbackProviders: ['ollama'] })) === '["chatgpt","ollama"]');
check('providerChain: nessun fallback se lista vuota', JSON.stringify(providerChain({ provider: 'token-plan', fallbackProviders: [] })) === '["token-plan"]');
check('TRANSPORTS registra json+vision per chatgpt', typeof TRANSPORTS.chatgpt?.json === 'function' && typeof TRANSPORTS.chatgpt?.vision === 'function');
check('TRANSPORTS non instrada i provider HTTP', TRANSPORTS.ollama === undefined && TRANSPORTS['token-plan'] === undefined);

if (prevBinEnv !== undefined) process.env.RADAR_CODEX_BIN = prevBinEnv; else delete process.env.RADAR_CODEX_BIN;
resetCodexBinCache();

console.log('— Parser JSON tollerante (output Codex) —');
check('parseJsonLoose: JSON puro', parseJsonLoose('{"a":1}')?.a === 1);
check('parseJsonLoose: markdown attorno', parseJsonLoose('Ecco:\n```json\n{"camere":2}\n```')?.camere === 2);
check('parseJsonLoose: testo senza JSON → null', parseJsonLoose('non lo so') === null);
check('parseJsonLoose: vuoto → null', parseJsonLoose('') === null);

console.log('— materializeImages: data URL → file (codex exec -i) —');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-test-img-'));
try {
  const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const files = materializeImages([`data:image/png;base64,${png1x1}`, 'non-un-data-url'], tmpDir);
  check('materializza solo i data URL validi', files.length === 1, String(files.length));
  check('estensione dal content-type', String(files[0] || '').endsWith('.png'), String(files[0]));
  check('file scritto non vuoto', Boolean(files[0]) && fs.statSync(files[0]).size > 0);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`\n${ok} OK, ${ko} FAIL`);
process.exit(ko ? 1 : 0);
