import {z} from 'zod';
import {validCpfOrNull,formatCpf} from '@/lib/leads/cpf-rules';

export const EXTRACT_FIELDS=['NOME COMPLETO','RG','DATA DE NASCIMENTO','CIDADE','ESTADO','ENDERECO','BAIRRO','CEP','NACIONALIDADE','ESTADO CIVIL','PROFISSAO'] as const;
const bounded=z.string().trim().min(1).max(500).refine(v=>!/[\u0000-\u001f\u007f]/.test(v)&&!v.includes('{{')&&!v.includes('}}'));
const evidence=z.object({value:bounded,page:z.number().int().min(1).max(120)}).strict().nullable();
const identityKeys=['name','cpf','rg','birth','nationality','civilStatus','profession'] as const;
const addressKeys=['holder','city','state','street','district','cep'] as const;
export const extractedSchema=z.object({
  identity:z.object({recognized:z.boolean(),name:evidence,cpf:evidence,rg:evidence,birth:evidence,nationality:evidence,civilStatus:evidence,profession:evidence}).strict(),
  address:z.object({recognized:z.boolean(),holder:evidence,city:evidence,state:evidence,street:evidence,district:evidence,cep:evidence}).strict()
}).strict();
export type Extracted=z.infer<typeof extractedSchema>;
const fieldSchema={anyOf:[{type:'null'},{type:'object',additionalProperties:false,required:['value','page'],properties:{value:{type:'string'},page:{type:'integer'}}}]};
const objectSchema=(keys:readonly string[])=>({type:'object',additionalProperties:false,required:['recognized',...keys],properties:{recognized:{type:'boolean'},...Object.fromEntries(keys.map(k=>[k,fieldSchema]))}});
export const extractionFormat={type:'json_schema' as const,name:'gojus_contract_fields',strict:true as const,schema:{type:'object',additionalProperties:false,required:['identity','address'],properties:{identity:objectSchema(identityKeys),address:objectSchema(addressKeys)}}};

const normalizeName=(v:string)=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/\s+/g,' ').trim();
const states:Record<string,string>={ACRE:'AC',ALAGOAS:'AL',AMAPA:'AP',AMAZONAS:'AM',BAHIA:'BA',CEARA:'CE','DISTRITO FEDERAL':'DF','ESPIRITO SANTO':'ES',GOIAS:'GO',MARANHAO:'MA','MATO GROSSO':'MT','MATO GROSSO DO SUL':'MS','MINAS GERAIS':'MG',PARA:'PA',PARAIBA:'PB',PARANA:'PR',PERNAMBUCO:'PE',PIAUI:'PI','RIO DE JANEIRO':'RJ','RIO GRANDE DO NORTE':'RN','RIO GRANDE DO SUL':'RS',RONDONIA:'RO',RORAIMA:'RR','SANTA CATARINA':'SC','SAO PAULO':'SP',SERGIPE:'SE',TOCANTINS:'TO'};
export function residenceUF(v:string){
  const n=normalizeName(v);return Object.values(states).includes(n)?n:states[n]||null;
}
export function validBirth(v:string,now=new Date()){
  const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);if(!m)return null;
  const d=new Date(Date.UTC(Number(m[3]),Number(m[2])-1,Number(m[1])));
  return d.getUTCDate()===Number(m[1])&&d.getUTCMonth()===Number(m[2])-1&&d.getUTCFullYear()===Number(m[3])&&d<=now&&d.getUTCFullYear()>=1900?v:null;
}
type Source={attachmentId:string;page:number;value:string};
export type ExtractionReview={fields:Record<string,Source>;warnings:string[];cpfStatus:'match'|'conflict'|'missing'|'unregistered';cpfCandidate:string|null;cpfSource:{attachmentId:string;page:number}|null};
export function reviewExtraction(input:Extracted,context:{leadName:string;storedCpf:string|null;identityId:string;addressId:string;required:readonly string[];now?:Date}):ExtractionReview{
  const out:ExtractionReview={fields:{},warnings:[],cpfStatus:'missing',cpfCandidate:null,cpfSource:null};
  const id=input.identity,address=input.address;
  const cpf=id.recognized?validCpfOrNull(id.cpf?.value):null;
  const registered=validCpfOrNull(context.storedCpf);
  if(cpf&&registered&&cpf!==registered){out.cpfStatus='conflict';out.warnings.push('CPF do documento diverge do cadastro. Confira o titular antes de gerar.');return out;}
  const name=id.recognized?id.name?.value:null;
  const sameName=!!name&&normalizeName(name)===normalizeName(context.leadName);
  if(!name||(!sameName&&!(cpf&&registered&&cpf===registered))){
    out.warnings.push('Não foi possível vincular a identidade ao titular do lead. Confira manualmente.');return out;
  }
  out.cpfStatus=cpf?(registered?'match':'unregistered'):'missing';
  if(cpf&&id.cpf)out.cpfSource={attachmentId:context.identityId,page:id.cpf.page};
  if(cpf&&!registered)out.cpfCandidate=formatCpf(cpf);
  if(!cpf)out.warnings.push('CPF não identificado no documento. Confira a fonte original.');
  const add=(key:string,field:z.infer<typeof evidence>,source:string,transform:(v:string)=>string|null=v=>v)=>{
    if(!context.required.includes(key)||!field)return;
    const value=transform(field.value);if(value)out.fields[key]={attachmentId:source,page:field.page,value};
  };
  add('NOME COMPLETO',id.name,context.identityId);add('RG',id.rg,context.identityId,v=>/^[\dA-Za-z.\- /]{3,30}$/.test(v)&&/\d/.test(v)?v:null);
  add('DATA DE NASCIMENTO',id.birth,context.identityId,v=>validBirth(v,context.now));
  add('NACIONALIDADE',id.nationality,context.identityId);add('ESTADO CIVIL',id.civilStatus,context.identityId);add('PROFISSAO',id.profession,context.identityId);
  if(address.recognized&&address.holder&&normalizeName(address.holder.value)===normalizeName(name)){
    add('CIDADE',address.city,context.addressId);add('ESTADO',address.state,context.addressId,residenceUF);
    add('ENDERECO',address.street,context.addressId);add('BAIRRO',address.district,context.addressId);
    add('CEP',address.cep,context.addressId,v=>/^\d{5}-?\d{3}$/.test(v)?v:null);
  }else out.warnings.push('Comprovante de residência não vinculado ao titular. Confira endereço, cidade e UF manualmente.');
  return out;
}
