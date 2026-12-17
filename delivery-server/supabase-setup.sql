-- Una sola vez, en el editor SQL de Supabase (proyecto OldFace): esquema y usuario propios de Comida a domicilio.
-- Cambia PON_AQUI_LA_CLAVE por una contraseña larga y guárdala solo en el .env del servidor (DELIVERY_SUPABASE_PASSWORD).
-- Las tablas las crea el propio servidor al arrancar (supabase.js). El esquema NO se añade a la API de datos de Supabase.
create role delivery_app login password 'PON_AQUI_LA_CLAVE' noinherit nocreatedb nocreaterole;
create schema if not exists delivery;
grant usage, create on schema delivery to delivery_app;
revoke all on schema delivery from public, anon, authenticated;
