import { useEffect, useState } from 'react';
import { get } from './api';

/** Dati di una pagina che non fanno parte di quelli aggiornati di continuo. */
export function useGet(path) {
  const [out, setOut] = useState({}), [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    get(path).then(data => live && setOut({ data }), e => live && setOut({ error: e.message }));
    return () => { live = false; };
  }, [path, again]);
  return { ...out, load: () => { setOut({}); setAgain(again + 1); } };
}
