-- Comida a domicilio — esquema SQLite. Todos los importes son ENTEROS en céntimos (12,50 € → 1250).
-- Los tiempos son milisegundos (Date.now()). Todas las tablas tienen clave primaria (copia en Supabase).

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER
);

-- price_currency: moneda en la que el restaurante pone sus precios · currency: la que ve el cliente.
-- Son la misma salvo en Venezuela (USD → VES): precio que se ve = precio × rate (tasa del día, del panel).
CREATE TABLE IF NOT EXISTS countries (
  code           TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  price_currency TEXT NOT NULL,
  currency       TEXT NOT NULL,
  rate           REAL,
  rate_at        INTEGER,
  delivery_base  INTEGER NOT NULL DEFAULT 250,   -- envío con riders de OldFace (en price_currency): fijo…
  delivery_km    INTEGER NOT NULL DEFAULT 60,    -- …más esto por kilómetro
  rider_base     INTEGER NOT NULL DEFAULT 200,   -- lo que gana el rider por entrega: fijo…
  rider_km       INTEGER NOT NULL DEFAULT 50,    -- …más esto por kilómetro
  card           INTEGER NOT NULL DEFAULT 0,     -- se puede pagar con tarjeta (Stripe)
  mobile_pay     INTEGER NOT NULL DEFAULT 0,     -- Pago Móvil (Venezuela), directo al restaurante
  pay_info       TEXT,                           -- adónde ingresan a OldFace los riders y restaurantes que deben dinero
  phone_code     TEXT,
  lat            REAL, lng REAL, zoom REAL,
  active         INTEGER NOT NULL DEFAULT 1,
  sort_order     INTEGER NOT NULL DEFAULT 0
);

-- Tipos de comida (los que elige el cliente en la portada)
CREATE TABLE IF NOT EXISTS categories (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  icon       TEXT,
  active     INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- Suscripciones: 0 al mes = solo comisión. commission en % del pedido
CREATE TABLE IF NOT EXISTS plans (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  perks      TEXT,
  price_eur  INTEGER NOT NULL DEFAULT 0,
  price_usd  INTEGER NOT NULL DEFAULT 0,
  commission REAL NOT NULL,
  featured   INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS document_types (
  id         INTEGER PRIMARY KEY,
  owner      TEXT NOT NULL,                     -- restaurant | rider
  key        TEXT NOT NULL,
  name       TEXT NOT NULL,
  help       TEXT,
  required   INTEGER NOT NULL DEFAULT 1,
  has_expiry INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (owner, key)
);

-- AUTOINCREMENT aquí y en riders: un número borrado no se repite, porque sus cuentas se conservan
CREATE TABLE IF NOT EXISTS restaurants (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id      TEXT NOT NULL,                  -- usuario de OldFace
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'restaurant',   -- restaurant | fast_food | cafe | bakery | other
  description   TEXT,
  phone         TEXT,
  email         TEXT,
  legal_name    TEXT,
  tax_id        TEXT,
  country       TEXT NOT NULL REFERENCES countries(code),
  city          TEXT,
  address       TEXT,
  address_note  TEXT,
  lat           REAL, lng REAL,
  timezone      TEXT NOT NULL DEFAULT 'Europe/Madrid',
  logo          TEXT,
  cover         TEXT,
  status        TEXT NOT NULL DEFAULT 'draft',  -- draft | pending | approved | rejected | suspended
  status_note   TEXT,
  accepting     INTEGER NOT NULL DEFAULT 1,     -- 0 = en pausa (no admite pedidos aunque esté en horario)
  delivery_mode TEXT NOT NULL DEFAULT 'oldface',-- oldface | own | both
  pickup        INTEGER NOT NULL DEFAULT 0,
  radius_km     REAL NOT NULL DEFAULT 5,
  min_order     INTEGER NOT NULL DEFAULT 0,
  own_fee       INTEGER NOT NULL DEFAULT 0,     -- envío con repartidores propios
  prep_min      INTEGER NOT NULL DEFAULT 25,
  plan_id       INTEGER REFERENCES plans(id),
  commission    REAL,                           -- NULL = la del plan
  featured      INTEGER NOT NULL DEFAULT 0,
  team_code     TEXT UNIQUE,                    -- código con el que entran sus repartidores propios
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  submitted_at  INTEGER,
  approved_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_rest_owner ON restaurants(owner_id);
CREATE INDEX IF NOT EXISTS idx_rest_geo ON restaurants(status, lat, lng);

CREATE TABLE IF NOT EXISTS restaurant_categories (
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  category_id   INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (restaurant_id, category_id)
);

-- day: 0 = lunes … 6 = domingo. Si close <= open, cierra al día siguiente (20:00–02:00)
CREATE TABLE IF NOT EXISTS restaurant_hours (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  day           INTEGER NOT NULL,
  open          TEXT NOT NULL,
  close         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hours_rest ON restaurant_hours(restaurant_id);

-- file: nombre dentro de uploads/private (nunca tiene enlace público)
CREATE TABLE IF NOT EXISTS restaurant_documents (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  type_id       INTEGER NOT NULL REFERENCES document_types(id),
  file          TEXT NOT NULL,
  expires_at    TEXT,                           -- AAAA-MM-DD
  status        TEXT NOT NULL DEFAULT 'pending',-- pending | approved | rejected
  note          TEXT,
  created_at    INTEGER NOT NULL,
  reviewed_at   INTEGER,
  UNIQUE (restaurant_id, type_id)
);

CREATE TABLE IF NOT EXISTS menu_sections (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  sort_order    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sections_rest ON menu_sections(restaurant_id);

-- kind 'menu' = menú cerrado: sus platos se eligen con los grupos de opciones (primero, segundo, bebida…)
CREATE TABLE IF NOT EXISTS products (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  section_id    INTEGER NOT NULL REFERENCES menu_sections(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL DEFAULT 'dish',
  name          TEXT NOT NULL,
  description   TEXT,
  price         INTEGER NOT NULL,
  photos        TEXT NOT NULL DEFAULT '[]',     -- archivos en orden: el primero es la foto principal
  allergens     TEXT NOT NULL DEFAULT '[]',
  available     INTEGER NOT NULL DEFAULT 1,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_products_rest ON products(restaurant_id, section_id);

-- El cliente elige entre min y max opciones de cada grupo (min 0 = opcional: extras)
CREATE TABLE IF NOT EXISTS option_groups (
  id         INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  min        INTEGER NOT NULL DEFAULT 0,
  max        INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_groups_product ON option_groups(product_id);
CREATE TABLE IF NOT EXISTS options (
  id         INTEGER PRIMARY KEY,
  group_id   INTEGER NOT NULL REFERENCES option_groups(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  price      INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_options_group ON options(group_id);

-- Riders: la misma cuenta de OldFace que el cliente. Solo se guarda su última posición, y solo mientras está conectado
CREATE TABLE IF NOT EXISTS riders (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  phone        TEXT NOT NULL,
  country      TEXT NOT NULL REFERENCES countries(code),
  city         TEXT NOT NULL,
  vehicle      TEXT NOT NULL,                   -- motorbike | bike | scooter | car | foot
  plate        TEXT,
  status       TEXT NOT NULL DEFAULT 'draft',   -- draft | pending | approved | rejected | suspended
  status_note  TEXT,
  online       INTEGER NOT NULL DEFAULT 0,
  lat          REAL, lng REAL, loc_at INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  submitted_at INTEGER,
  approved_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_riders_online ON riders(online, country);
CREATE TABLE IF NOT EXISTS rider_documents (
  id          INTEGER PRIMARY KEY,
  rider_id    INTEGER NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
  type_id     INTEGER NOT NULL REFERENCES document_types(id),
  file        TEXT NOT NULL,
  expires_at  TEXT,
  status      TEXT NOT NULL DEFAULT 'pending',
  note        TEXT,
  created_at  INTEGER NOT NULL,
  reviewed_at INTEGER,
  UNIQUE (rider_id, type_id)
);
-- Repartidores propios de cada restaurante
CREATE TABLE IF NOT EXISTS restaurant_riders (
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  rider_id      INTEGER NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (restaurant_id, rider_id)
);
CREATE INDEX IF NOT EXISTS idx_team_rider ON restaurant_riders(rider_id);

-- Direcciones de entrega de cada cliente
CREATE TABLE IF NOT EXISTS addresses (
  id         INTEGER PRIMARY KEY,
  user_id    TEXT NOT NULL,
  label      TEXT NOT NULL DEFAULT 'other',       -- home | work | other
  address    TEXT NOT NULL,
  city       TEXT,
  note       TEXT,                                -- piso, puerta, timbre…
  lat        REAL NOT NULL, lng REAL NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_addr_user ON addresses(user_id);

-- Pedidos. Importes en céntimos de price_currency; total_local, en la moneda del cliente (total × rate del momento).
-- Se copian nombre, dirección y precios: el pedido no cambia aunque luego cambie la carta.
-- status: placed → preparing → ready → picked_up → delivered · cancelled (cliente) · rejected (restaurante, administrador o sin respuesta)
-- Promociones. code NULL: se aplica sola. La paga quien la crea: un restaurante u OldFace (entonces restaurant_id NULL = en todos)
CREATE TABLE IF NOT EXISTS promos (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER REFERENCES restaurants(id) ON DELETE CASCADE,
  paid_by       TEXT NOT NULL,                    -- restaurant | oldface
  code          TEXT,                             -- en mayúsculas; único entre los del mismo restaurante (o los de OldFace)
  title         TEXT,                             -- para quien la crea
  kind          TEXT NOT NULL,                    -- percent | amount | free_delivery
  value         INTEGER NOT NULL DEFAULT 0,       -- % o importe
  min_order     INTEGER NOT NULL DEFAULT 0,
  max_discount  INTEGER,
  currency      TEXT,                             -- moneda de los importes (NULL: no tiene ninguno)
  country       TEXT REFERENCES countries(code),  -- NULL: todos
  starts_at     INTEGER,
  ends_at       INTEGER,
  max_uses      INTEGER,                          -- en total
  per_user      INTEGER,                          -- por cliente
  first_order   INTEGER NOT NULL DEFAULT 0,       -- solo en el primer pedido (en ese restaurante, o en OldFace si es de OldFace)
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_promos_rest ON promos(restaurant_id, active);
CREATE INDEX IF NOT EXISTS idx_promos_code ON promos(code);

CREATE TABLE IF NOT EXISTS orders (
  id              INTEGER PRIMARY KEY,
  code            TEXT NOT NULL UNIQUE,
  user_id         TEXT,                           -- NULL si el cliente eliminó su cuenta
  client_key      TEXT,                           -- evita pedidos repetidos si se reenvía la petición
  restaurant_id   INTEGER REFERENCES restaurants(id) ON DELETE SET NULL,
  restaurant_name TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'placed',
  type            TEXT NOT NULL,                  -- delivery | pickup
  customer_name   TEXT,
  customer_phone  TEXT,
  address         TEXT, address_note TEXT,
  lat             REAL, lng REAL, km REAL,
  note            TEXT,
  payment         TEXT NOT NULL DEFAULT 'cash',   -- cash | card | mobile
  pay_status      TEXT,                           -- ver pay.js
  pay_ref         TEXT,                           -- referencia del Pago Móvil
  intent_id       TEXT UNIQUE,                    -- pago en Stripe
  refunded        INTEGER NOT NULL DEFAULT 0,
  cash_from       INTEGER,                        -- con cuánto paga (moneda del cliente), para llevar cambio
  price_currency  TEXT NOT NULL,
  currency        TEXT NOT NULL,
  rate            REAL NOT NULL,
  subtotal        INTEGER NOT NULL,
  fee             INTEGER NOT NULL,
  tip             INTEGER NOT NULL DEFAULT 0,     -- propina: entera para quien lo reparte
  discount        INTEGER NOT NULL DEFAULT 0,     -- total = platos + envío + propina − descuento
  discount_by     TEXT,                           -- quién lo paga: restaurant | oldface
  promo_id        INTEGER REFERENCES promos(id) ON DELETE SET NULL,
  promo_code      TEXT,
  total           INTEGER NOT NULL,
  total_local     INTEGER NOT NULL,
  commission      REAL NOT NULL,                  -- % en el momento del pedido
  eta_min         INTEGER,
  ready_at        INTEGER,                        -- cuándo estará (o estuvo) listo en la cocina
  eta_at          INTEGER,                        -- cuándo lo tendrá el cliente
  courier         TEXT,                           -- own (reparte el restaurante) | oldface (rider de OldFace) | NULL (recoger)
  reminded        INTEGER NOT NULL DEFAULT 0,     -- ya se recordó al restaurante que lo tiene sin responder
  cancel_reason   TEXT,
  rider_id        INTEGER REFERENCES riders(id) ON DELETE SET NULL,
  rider_pay       INTEGER,                        -- lo que gana el rider de OldFace (NULL si es del restaurante)
  delivery_code   TEXT,                           -- el cliente se lo dice al rider para confirmar la entrega
  arrived_at      INTEGER,                        -- el rider está en el restaurante
  picked_at       INTEGER,
  door_at         INTEGER,                        -- el rider está en la puerta del cliente
  issue           TEXT,                           -- problema contado por el rider: lo mira el administrador
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  UNIQUE (user_id, client_key)
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, id);
CREATE INDEX IF NOT EXISTS idx_orders_rest ON orders(restaurant_id, status, id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_orders_rider ON orders(rider_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_promo ON orders(promo_id);
-- A quién se ha ofrecido cada pedido (una oferta viva por pedido y por rider)
CREATE TABLE IF NOT EXISTS order_offers (
  id         INTEGER PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  rider_id   INTEGER NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
  status     TEXT NOT NULL,                       -- offered | accepted | rejected | expired | cancelled
  pay        INTEGER NOT NULL,
  km         REAL NOT NULL,                       -- del rider al restaurante
  tries      INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE (order_id, rider_id)
);
CREATE INDEX IF NOT EXISTS idx_offers_rider ON order_offers(rider_id, status);
CREATE TABLE IF NOT EXISTS order_items (
  id         INTEGER PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER,
  name       TEXT NOT NULL,
  qty        INTEGER NOT NULL,
  unit       INTEGER NOT NULL,                    -- plato + opciones
  options    TEXT NOT NULL DEFAULT '[]',          -- [{ id, group, name, price }]
  note       TEXT
);
CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
CREATE TABLE IF NOT EXISTS order_events (
  id       INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status   TEXT NOT NULL,                         -- un estado del pedido, o assigned | unassigned | arrived | door | issue
  actor    TEXT,                                  -- customer | restaurant | rider | admin | system
  at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_order ON order_events(order_id);

-- Pedidos con tarjeta sin terminar de pagar (todavía no son pedidos). data: el pedido completo, se borra al acabar
CREATE TABLE IF NOT EXISTS checkouts (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  client_key TEXT NOT NULL,
  data       TEXT NOT NULL,
  amount     INTEGER NOT NULL,
  currency   TEXT NOT NULL,
  promo_id   INTEGER,                             -- cuenta como usada mientras se paga
  intent_id  TEXT,
  created_at INTEGER NOT NULL,                    -- 0: abandonado, falta soltar el dinero en Stripe
  UNIQUE (user_id, client_key)
);
CREATE TABLE IF NOT EXISTS refunds (
  id         TEXT PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount     INTEGER NOT NULL,
  charge     TEXT NOT NULL,                       -- quién lo paga: restaurant | oldface
  reason     TEXT,
  status     TEXT NOT NULL,                       -- pending | done | failed
  created_at INTEGER NOT NULL,
  done_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_refunds_order ON refunds(order_id);
CREATE INDEX IF NOT EXISTS idx_refunds_status ON refunds(status);

-- Cuentas con restaurantes y riders (wallet.js). amount > 0: OldFace se lo debe · < 0: lo deben ellos. Solo se añade, nunca se cambia
CREATE TABLE IF NOT EXISTS ledger (
  id         INTEGER PRIMARY KEY,
  owner_type TEXT NOT NULL,                       -- restaurant | rider
  owner_id   INTEGER NOT NULL,
  currency   TEXT NOT NULL,
  amount     INTEGER NOT NULL,
  kind       TEXT NOT NULL,                       -- sale | commission | delivery | tip | collected | refund | plan | withdrawal | withdrawal_back | deposit | adjust
  order_id   INTEGER,
  ref_id     INTEGER,                             -- transfers.id
  note       TEXT,
  at         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ledger_owner ON ledger(owner_type, owner_id, id);
CREATE INDEX IF NOT EXISTS idx_ledger_kind ON ledger(kind, at);
-- Un pedido se apunta una sola vez
CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_once ON ledger(order_id, owner_type, kind) WHERE kind IN ('sale', 'commission', 'delivery', 'tip', 'collected');
-- Datos para cobrar, CIFRADOS. hint: lo único que se enseña (•••• y el final)
CREATE TABLE IF NOT EXISTS payout_accounts (
  owner_type TEXT NOT NULL,
  owner_id   INTEGER NOT NULL,
  method     TEXT NOT NULL,                       -- iban | bank | mobile
  data       TEXT NOT NULL,
  hint       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_type, owner_id)
);
-- Retiradas (out) e ingresos (in). account: copia cifrada de los datos, solo mientras está pendiente
CREATE TABLE IF NOT EXISTS transfers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_type TEXT NOT NULL,
  owner_id   INTEGER NOT NULL,
  owner_name TEXT,
  kind       TEXT NOT NULL,
  method     TEXT NOT NULL,                       -- iban | bank | mobile | transfer | card
  currency   TEXT NOT NULL,
  amount     INTEGER NOT NULL,
  status     TEXT NOT NULL,                       -- card (sin terminar de pagar) | pending | paid | rejected
  account    TEXT,
  hint       TEXT,
  reference  TEXT,
  intent_id  TEXT,
  note       TEXT,
  created_at INTEGER NOT NULL,
  done_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_transfers_owner ON transfers(owner_type, owner_id, id);
CREATE INDEX IF NOT EXISTS idx_transfers_status ON transfers(status, id);
-- Plan con cuota de un restaurante: se renueva cada mes con su saldo
CREATE TABLE IF NOT EXISTS subscriptions (
  restaurant_id INTEGER PRIMARY KEY REFERENCES restaurants(id) ON DELETE CASCADE,
  plan_id       INTEGER NOT NULL REFERENCES plans(id),
  price         INTEGER NOT NULL,
  currency      TEXT NOT NULL,
  started_at    INTEGER NOT NULL,
  renews_at     INTEGER NOT NULL,
  cancel        INTEGER NOT NULL DEFAULT 0,       -- 1: al acabar el mes pagado vuelve al plan sin cuota
  notified_at   INTEGER
);

-- Clientes a los que el administrador no deja pedir
CREATE TABLE IF NOT EXISTS blocked_users (
  user_id TEXT PRIMARY KEY,
  reason  TEXT,
  at      INTEGER NOT NULL
);

-- Valoraciones: una por pedido entregado, solo de quien lo pidió
CREATE TABLE IF NOT EXISTS reviews (
  order_id      INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  user_id       TEXT,                             -- NULL si eliminó su cuenta (también se borra lo que escribió)
  restaurant_id INTEGER REFERENCES restaurants(id) ON DELETE SET NULL,
  rider_id      INTEGER REFERENCES riders(id) ON DELETE SET NULL,
  stars         INTEGER NOT NULL,
  rider_stars   INTEGER,
  comment       TEXT,
  reply         TEXT,                             -- respuesta del restaurante
  reply_at      INTEGER,
  hidden        INTEGER NOT NULL DEFAULT 0,       -- la ha escondido el administrador: ni se ve ni cuenta
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reviews_rest ON reviews(restaurant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_reviews_rider ON reviews(rider_id);

-- Soporte: conversaciones con el administrador
CREATE TABLE IF NOT EXISTS tickets (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       TEXT NOT NULL,
  role          TEXT NOT NULL,                    -- customer | restaurant | rider
  name          TEXT,                             -- con qué nombre escribe
  order_id      INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  restaurant_id INTEGER REFERENCES restaurants(id) ON DELETE SET NULL,
  topic         TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open',     -- open | closed
  unread_user   INTEGER NOT NULL DEFAULT 0,
  unread_admin  INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, updated_at);
CREATE TABLE IF NOT EXISTS ticket_messages (
  id        INTEGER PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  sender    TEXT NOT NULL,                        -- user | admin
  body      TEXT NOT NULL,
  at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_messages ON ticket_messages(ticket_id, id);

-- Quién hizo qué desde el panel (sin datos personales ni contenido de documentos)
CREATE TABLE IF NOT EXISTS audit_log (
  id     INTEGER PRIMARY KEY,
  actor  TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  at     INTEGER NOT NULL
);
