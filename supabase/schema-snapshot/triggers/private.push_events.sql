CREATE TRIGGER push_events_dispatch AFTER INSERT ON private.push_events FOR EACH ROW EXECUTE FUNCTION private.push_events_dispatch();
