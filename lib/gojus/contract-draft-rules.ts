import { closingFieldFor, type ClosingSituation } from '@/lib/closing-documents/rules';

type Template = { id:string; name:string; kind:'docx'|'pdf'; checklistIds:string[]; situation:ClosingSituation; known:string[]; unknown:string[] };
export type DraftSituation='adult'|'minor'|'rogo';
export const DRAFT_TTL_MS=23*60*60*1000;
export const DRAFT_TOTAL_MAX=12*1024*1024;

// No fallback to a different thesis or blanket generic template. Shared
// templates must be explicitly mapped to each eligible checklist.
export type ContractDraftPlan = {ready:boolean;reason:string|null;templates:Array<{id:string;name:string}>;fields:string[]};
export function contractDraftPlan(templates:readonly Template[],checklistId:string,situation:DraftSituation):ContractDraftPlan{
  const selected=templates.filter(t=>t.checklistIds.includes(checklistId)&&(t.situation==='all'||t.situation===situation));
  if(!selected.length)return {ready:false,reason:'Associe os modelos de fechamento à tese e ao tipo de assinatura.',templates:[],fields:[]};
  if(selected.length>6||new Set(selected.map(t=>t.id)).size!==selected.length||selected.some(t=>t.kind!=='docx'||!t.known.length||t.unknown.length||t.known.some(k=>!closingFieldFor(k)))){
    return {ready:false,reason:'Os modelos desta tese precisam ser Word (.docx), com campos reconhecidos e sem marcadores desconhecidos.',templates:selected.map(t=>({id:t.id,name:t.name})),fields:[]};
  }
  const fields=[...new Set(selected.flatMap(t=>t.known.map(k=>closingFieldFor(k)!.key)))];
  return {ready:true,reason:null,templates:selected.map(t=>({id:t.id,name:t.name})),fields};
}

export function draftValues(required:readonly string[],submitted:Record<string,string>,trusted:Record<string,string|null|undefined>){
  const manual=required.filter(k=>!Object.prototype.hasOwnProperty.call(trusted,k));
  if(Object.keys(submitted).some(k=>!manual.includes(k)))return null;
  const out:Record<string,string>={};
  for(const key of required){
    const value=(Object.prototype.hasOwnProperty.call(trusted,key)?trusted[key]:submitted[key])?.trim();
    if(!value||value.length>500||/[\u0000-\u001f\u007f]/.test(value)||value.includes('{{')||value.includes('}}'))return null;
    out[key]=value;
  }
  return out;
}
