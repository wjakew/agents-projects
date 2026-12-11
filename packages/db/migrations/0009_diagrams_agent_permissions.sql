-- Nowy zasób „diagrams” w macierzy uprawnień agenta (ADR-017): istniejący agenci dostają te same prawa, co do notatek.
UPDATE "agents"
SET "permissions" = "permissions" || jsonb_build_object('diagrams', coalesce("permissions" -> 'notes', '[]'::jsonb))
WHERE NOT ("permissions" ? 'diagrams');
