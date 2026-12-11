-- Nowy zasób „artifacts” w macierzy uprawnień agenta (ADR-019): istniejący agenci dostają te same prawa, co do notatek.
UPDATE "agents"
SET "permissions" = "permissions" || jsonb_build_object('artifacts', coalesce("permissions" -> 'notes', '[]'::jsonb))
WHERE NOT ("permissions" ? 'artifacts');
