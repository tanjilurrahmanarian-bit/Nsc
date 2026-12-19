-- Legacy student access is provided through narrowly scoped SECURITY DEFINER RPCs.
-- Keep direct table access closed; RLS is enabled with no direct-access policies.
REVOKE ALL PRIVILEGES ON TABLE public."Students" FROM anon, authenticated;
