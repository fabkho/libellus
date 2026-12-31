CREATE TRIGGER rooms_guard_notes_identity BEFORE INSERT ON rooms FOR EACH ROW EXECUTE FUNCTION private.guard_notes_room_identity();
