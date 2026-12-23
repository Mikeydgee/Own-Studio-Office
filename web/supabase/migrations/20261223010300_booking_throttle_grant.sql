-- SEC-03: the public booking action takes its hashed IP and email attempts
-- through the service-role server client. The sign-in throttle function was
-- granted to anon and authenticated only, so grant execute to service_role too.
-- Without this grant the throttle RPC fails and every booking is refused.

grant execute on function public.studio_auth_throttle_take(text, int, int) to service_role;
