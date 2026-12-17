/**
 * DeliveryPage — Comida a domicilio (/comida).
 *   /comida               portada: restaurantes cerca         /comida/r/:id          carta de un restaurante
 *   /comida/carrito       carrito y confirmar                 /comida/pedidos, /comida/pedido/:id
 *   /comida/cuenta        mis direcciones y mis negocios
 *   /comida/nuevo         registrar un negocio                /comida/negocio/:id    panel del restaurante
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Routes, Route, useNavigate, useParams } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';
import { useDeliveryStore } from '../../store/deliveryStore';
import { deliveryApi } from '../../utils/deliveryApi';
import { tr } from '../../i18n';
import { Screen, Header, Btn, Center, Spinner } from './ui.jsx';
import { ShopContext } from './shared.jsx';
import ShopHome from './ShopHome.jsx';
import RestaurantPage from './RestaurantPage.jsx';
import Checkout from './Checkout.jsx';
import { OrdersPage, OrderPage, AccountPage } from './Orders.jsx';
import { NewBusiness } from './Businesses.jsx';
import BusinessPanel from './BusinessPanel.jsx';
import Support from './Support.jsx';

export default function DeliveryPage() {
  const navigate = useNavigate();
  const userId = useAuthStore(s => s.user?.id);
  const { addressId, bind } = useDeliveryStore();
  const [boot, setBoot] = useState(null);
  const [addresses, setAddresses] = useState([]);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    bind(userId);
    Promise.all([deliveryApi('/app/bootstrap'), deliveryApi('/shop/addresses')]).then(([b, d]) => { setAddresses(d.addresses); setBoot(b); }).catch(e => setError(e.message));
  }, [userId, bind]);
  useEffect(load, [load]);
  const exit = () => navigate('/');
  const ctx = useMemo(() => ({ boot, addresses, setAddresses, address: addresses.find(a => a.id === addressId) || addresses[0] || null }), [boot, addresses, addressId]);

  if (!boot || boot.app.maintenance) return (
    <Screen>
      <Header title={tr('Comida a domicilio')} onBack={exit} />
      <Center>
        {error ? <><p style={{ fontWeight: 600, margin: 0 }}>{error}</p><Btn onClick={load} style={{ width: 220 }}>{tr('Reintentar')}</Btn></>
          : boot ? <p style={{ fontWeight: 600 }}>{tr('Estamos haciendo mejoras. Vuelve a intentarlo en unos minutos.')}</p> : <Spinner />}
      </Center>
    </Screen>
  );
  return (
    <ShopContext.Provider value={ctx}>
      <Screen>
        <Routes>
          <Route path="r/:id" element={<RestaurantPage />} />
          <Route path="carrito" element={<Checkout />} />
          <Route path="pedidos" element={<OrdersPage />} />
          <Route path="pedido/:id" element={<OrderPage />} />
          <Route path="cuenta" element={<AccountPage />} />
          <Route path="ayuda" element={<HelpRoute />} />
          <Route path="ayuda/:id" element={<HelpRoute />} />
          <Route path="nuevo" element={<NewBusiness boot={boot} />} />
          <Route path="negocio/:id" element={<PanelRoute boot={boot} />} />
          <Route path="*" element={<ShopHome onExit={exit} />} />
        </Routes>
      </Screen>
    </ShopContext.Provider>
  );
}
/** Ayuda: desde Cuenta o al tocar un aviso (con la conversación) */
function HelpRoute() {
  const { id } = useParams(), navigate = useNavigate();
  return <Support key={id} ticketId={/^\d+$/.test(id || '') ? id : undefined} onClose={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/comida/cuenta', { replace: true }))} />;
}
function PanelRoute({ boot }) {
  const { id } = useParams();
  return <BusinessPanel key={id} id={id} boot={boot} />;
}
