type Flag=boolean|null;
export type NegotiationSnapshot={
  baseCents:number;offersCents:number[];selectedOffer:1|2|3|null;
  accepted:Flag;payoutCompleted:Flag;payoutBeforeAssignment:Flag;
};
function cents(v:unknown):v is number{
  return typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
}
function flag(v:unknown):v is Flag{return v===null||typeof v==='boolean';}
/** Only the persisted allowlisted projection is returned; never spread provider JSON. */
export function negotiationSnapshot(value:unknown):NegotiationSnapshot|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const v=value as Record<string,unknown>;
  if(!cents(v.baseCents)||!Array.isArray(v.offersCents)||v.offersCents.length>3||
    !v.offersCents.every(cents)||!(v.selectedOffer===null||v.selectedOffer===1||v.selectedOffer===2||v.selectedOffer===3)||
    !flag(v.accepted)||!flag(v.payoutCompleted)||!flag(v.payoutBeforeAssignment))return null;
  return {baseCents:v.baseCents,offersCents:[...v.offersCents],selectedOffer:v.selectedOffer,
    accepted:v.accepted,payoutCompleted:v.payoutCompleted,payoutBeforeAssignment:v.payoutBeforeAssignment};
}
export type NegotiationSheet={
  leadId:string;stageName:string;localStatus:'open'|'won'|'lost';
  sourceRevision:string;sourceUpdatedAt:string;financial:NegotiationSnapshot;
  currency:'BRL';qaProjection:true;
  contractSignature:'unverified';recognizedRevenueCents:null;selectedAmountCents:null;
};
export function parseNegotiationLeadId(params:URLSearchParams):string|null{
  if([...params.keys()].some(k=>k!=='leadId')||params.getAll('leadId').length!==1)return null;
  const id=params.get('leadId');
  return id&&/^[A-Za-z0-9_-]{1,128}$/.test(id)?id:null;
}
