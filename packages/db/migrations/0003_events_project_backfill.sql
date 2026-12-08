-- Uzupełnia events.project_id dla zdarzeń zapisanych przed fazą 3 (filtrowanie feedu po zakresie agenta).
UPDATE "events" e SET "project_id" = p."id"
FROM "projects" p
WHERE e."object_type" = 'project' AND e."project_id" IS NULL AND p."id"::text = e."object_id";
--> statement-breakpoint
UPDATE "events" e SET "project_id" = t."project_id"
FROM "tasks" t
WHERE e."object_type" = 'task' AND e."project_id" IS NULL AND t."id"::text = e."object_id";
--> statement-breakpoint
UPDATE "events" e SET "project_id" = n."project_id"
FROM "notes" n
WHERE e."object_type" = 'note' AND e."project_id" IS NULL AND n."id"::text = e."object_id";
