CREATE TRIGGER feedback_linear_enqueue AFTER INSERT ON feedback FOR EACH ROW EXECUTE FUNCTION private.feedback_linear_enqueue();

CREATE TRIGGER feedback_linear_gone BEFORE DELETE ON feedback FOR EACH ROW EXECUTE FUNCTION private.feedback_linear_gone();

CREATE TRIGGER feedback_rate_limit BEFORE INSERT ON feedback FOR EACH ROW EXECUTE FUNCTION private.feedback_rate_limit();
