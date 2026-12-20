-- The API, its jobs and the search connect as app_runtime since create-itaca 0.16.0: a role that
-- reads and writes rows and nothing else. Refreshing the materialized view search_words needs its
-- owner, so the refresh goes through this function, which runs as its owner (SECURITY DEFINER) and
-- can do that one thing only. Every role that can connect may call it, as with any function: the
-- worst it does is re-read the words already on the site.
CREATE FUNCTION search_refresh_words() RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY search_words;
END
$$;
