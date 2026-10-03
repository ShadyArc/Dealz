-- More shops for the Shops tab: gaming, audio, watches and laptops had too few comparisons.
-- All allow reading their product feed in robots.txt (checked again on every read).
insert into public.shops (id, name, website, feed, phone, whatsapp) values
  ('wish', 'Wish.lk', 'https://wish.lk', 'woo', '0778999979', null),
  ('nastars', 'Nastars', 'https://nastars.com', 'woo', '0112573764', '94759336336'),
  ('techsparrow', 'TechSparrow', 'https://techsparrow.lk', 'shopify', '0771174601', null),
  ('toyo', 'Toyo.lk', 'https://toyo.lk', 'woo', '0777044881', null),
  ('genarc', 'GenArc', 'https://genarc.lk', 'woo', '0760601900', '94760601900'),
  ('gadgetcity', 'Gadget City', 'https://gadgetcity.lk', 'woo', '0779270594', '94779270594'),
  ('mymemory', 'MyMemory', 'https://mymemorylk.com', 'woo', '0770857146', null)
on conflict (id) do nothing;
