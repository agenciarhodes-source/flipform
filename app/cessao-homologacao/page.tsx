import {notFound} from 'next/navigation';
import {stagingConfigUiAllowed} from '@/lib/cessao-credit/config-policy';
import {CessaoAccess} from './access';
export const dynamic='force-dynamic';
export default function CessaoHomologacao(){
  if(!stagingConfigUiAllowed(process.env))notFound();
  return <CessaoAccess/>;
}
