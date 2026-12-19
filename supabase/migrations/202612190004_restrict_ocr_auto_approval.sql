-- OCR auto-approval is a privileged server operation. The Vercel API route
-- calls this RPC with the server-only Supabase service-role client.
REVOKE ALL ON FUNCTION public.auto_approve_verification(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_approve_verification(text, text, text) TO service_role;
