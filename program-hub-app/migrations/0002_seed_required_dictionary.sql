INSERT INTO dictionary_term (id, kind, canonical_name, aliases, enabled, sort_order)
VALUES ('customer_common', 'customer', '通用', '[]'::jsonb, true, 0)
ON CONFLICT (id) DO NOTHING;
