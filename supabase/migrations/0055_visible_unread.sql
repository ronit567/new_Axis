-- Count only messages a receiver can actually open. Match getMessages' hide
-- cutoff, ordering and 200-row limit without issuing receipts for unseen rows.
create or replace view public.conversation_list with (security_invoker = true) as
with mine as (
  select m.*, case when m.sender_id = auth.uid() then m.receiver_id else m.sender_id end as partner_id
  from public.messages m
  where m.sender_id = auth.uid() or m.receiver_id = auth.uid()
), visible as (
  select m.*, row_number() over (
    partition by m.listing_id, m.partner_id order by m.created_at desc, m.id desc
  ) as position
  from mine m
  left join public.conversation_hides h on h.user_id = auth.uid()
    and h.partner_id = m.partner_id and h.listing_id is not distinct from m.listing_id
  where h.hidden_at is null or m.created_at > h.hidden_at
)
select distinct on (listing_id, partner_id)
  id, listing_id, sender_id, receiver_id, body, created_at, read_at, partner_id,
  (count(*) filter (where receiver_id = auth.uid() and read_at is null)
    over (partition by listing_id, partner_id))::int as unread_count
from visible where position <= 200
order by listing_id, partner_id, created_at desc, id desc;
