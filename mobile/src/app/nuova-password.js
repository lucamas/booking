import { useData } from '../lib/data';
import { PasswordForm } from '../lib/password-form';
import { Bar, LinkText } from '../lib/ui';

/** Chi entra con la password provvisoria data dal circolo deve prima sceglierne una sua. */
export default function NuovaPassword() {
  const { logout } = useData();
  return <><Bar title="Scegli una password" /><PasswordForm text="Quella che hai usato è provvisoria: scegline una tua per continuare." /><LinkText onPress={logout} style={{ marginBottom: 40 }}>Entra con un altro accesso</LinkText></>;
}
