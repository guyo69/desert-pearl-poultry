-- The old Correct, rpc_void, turned off (16 Dec 2026, v1.5.0).
-- rpc_void(kind, id, reason) set voided_at on a record with no row in corrections and no
-- rebase of later counts, so a voided sale or money move disappeared from every screen and
-- from "Changes made by the farm manager". The app has not called it since rpc_correct
-- replaced it (26 Nov 2026); the farm manager corrects with Correct, which logs every change.
-- Live check on 16 Dec 2026: no record voided by it that rpc_correct did not make.
-- Only the grant changes: the function stays as it was (the database console can still run it),
-- and no record is changed.

revoke execute on function public.rpc_void(text, bigint, text) from public, anon, authenticated, service_role;
