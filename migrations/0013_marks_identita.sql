-- Memory of the rejected property survives disappearance of the original ad.
-- Kept with the human mark: prod->dev sync, snapshots and restore include it.
ALTER TABLE marks ADD COLUMN identita TEXT;
