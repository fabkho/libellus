CREATE TRIGGER follows_likes_on_end AFTER DELETE ON follows FOR EACH ROW EXECUTE FUNCTION private.likes_on_follow_end();

CREATE TRIGGER follows_push AFTER INSERT OR UPDATE OF accepted_at, declined_at ON follows FOR EACH ROW EXECUTE FUNCTION private.push_follows();
