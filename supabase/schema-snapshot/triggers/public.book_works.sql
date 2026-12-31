CREATE TRIGGER book_works_guard_pin BEFORE INSERT OR DELETE OR UPDATE ON book_works FOR EACH ROW EXECUTE FUNCTION private.guard_pinned_book_work();
