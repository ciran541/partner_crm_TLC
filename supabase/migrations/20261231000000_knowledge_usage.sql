-- How agents use Knowledge (agreed 2026-12-30): daily totals per type of answer,
-- and which article answered. Before this only unanswered and AI-answered
-- questions left a trace, so nobody could see whether Knowledge was used.
--
-- Never who asked, or what they asked: totals only. Adds a table and two
-- functions; changes no existing data.
--
-- Server-only: RLS on with no client policies.

CREATE TABLE IF NOT EXISTS public.knowledge_usage (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Singapore date
    day        date NOT NULL,
    -- Same list as ASK_KINDS in lib/insurance/knowledgeUsage.ts (pinned by a test)
    kind       text NOT NULL CONSTRAINT knowledge_usage_kind_check CHECK (kind IN ('article', 'live', 'calc', 'answer', 'related', 'none')),
    -- the article shown word for word (kind 'article'); no foreign key, so totals survive a deleted article
    article_id uuid,
    asks       integer NOT NULL DEFAULT 1 CHECK (asks > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS knowledge_usage_one_per_day
    ON public.knowledge_usage (day, kind, COALESCE(article_id, '00000000-0000-0000-0000-000000000000'::uuid));

ALTER TABLE public.knowledge_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.knowledge_usage FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.knowledge_count_ask(p_kind text, p_article uuid DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    INSERT INTO public.knowledge_usage AS u (day, kind, article_id)
    VALUES ((now() AT TIME ZONE 'Asia/Singapore')::date, p_kind, p_article)
    ON CONFLICT (day, kind, COALESCE(article_id, '00000000-0000-0000-0000-000000000000'::uuid))
    DO UPDATE SET asks = u.asks + 1;
$$;
REVOKE ALL ON FUNCTION public.knowledge_count_ask(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.knowledge_count_ask(text, uuid) TO service_role;

-- Everything the admin's Usage tab shows, for the last p_days days (today included).
CREATE OR REPLACE FUNCTION public.knowledge_usage_summary(p_days integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    WITH rows AS (
        SELECT * FROM public.knowledge_usage
         WHERE day > (now() AT TIME ZONE 'Asia/Singapore')::date - p_days
    ), shown AS (
        SELECT article_id, sum(asks)::int AS asks FROM rows WHERE article_id IS NOT NULL GROUP BY article_id
    )
    SELECT jsonb_build_object(
        'since',  (SELECT min(day) FROM public.knowledge_usage),
        'kinds',  COALESCE((SELECT jsonb_object_agg(kind, n) FROM (SELECT kind, sum(asks)::int AS n FROM rows GROUP BY kind) k), '{}'::jsonb),
        'top',    COALESCE((SELECT jsonb_agg(t ORDER BY t.asks DESC, t.title) FROM (
                      SELECT a.id, a.title, s.asks FROM shown s JOIN public.knowledge_articles a ON a.id = s.article_id
                       ORDER BY s.asks DESC, a.title LIMIT 10) t), '[]'::jsonb),
        'live',   (SELECT count(*) FROM public.knowledge_articles WHERE status = 'published'),
        'unused', (SELECT count(*) FROM public.knowledge_articles a WHERE a.status = 'published' AND NOT EXISTS (SELECT 1 FROM shown s WHERE s.article_id = a.id))
    );
$$;
REVOKE ALL ON FUNCTION public.knowledge_usage_summary(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.knowledge_usage_summary(integer) TO service_role;
