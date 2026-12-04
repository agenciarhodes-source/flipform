import type { NegotiationSheet } from '@/lib/cessao-credit/negotiation-projection';

const brl=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const amount=(cents:number)=>brl.format(cents/100);
const flag=(value:boolean|null)=>value===null?'Não informado':value?'Sim':'Não';

/** Presentational only. Not mounted in the production inbox or lead detail. */
export function CessaoNegotiationSheet({sheet}:{sheet:NegotiationSheet}){
  const f=sheet.financial;
  return <section aria-label="Ficha de negociação de cessão" className="space-y-4 rounded-xl border bg-card p-4 text-sm">
    <header><h2 className="font-semibold">Cessão de Crédito</h2><p className="text-muted-foreground">Homologação · dados sintéticos · somente leitura</p></header>
    <div className="space-y-1"><p>Etapa local: <strong>{sheet.stageName}</strong></p><p className="text-muted-foreground">Revisão financeira: {sheet.sourceRevision}</p><p className="text-muted-foreground">Atualização de origem: {sheet.sourceUpdatedAt}</p></div>
    <div className="border-t pt-3"><p>Base informada pelo financeiro</p><p className="text-xl font-semibold tabular-nums">{amount(f.baseCents)}</p><p className="text-muted-foreground">Não representa receita reconhecida.</p></div>
    <div className="space-y-2"><h3 className="font-medium">Valores recebidos da API</h3>
      {f.offersCents.length===0?<p>Nenhum valor informado.</p>:<ul className="space-y-1">{f.offersCents.map((value,i)=><li key={i} className="flex justify-between rounded-md border p-2"><span>Valor na posição {i+1}</span><strong className="tabular-nums">{amount(value)}</strong></li>)}</ul>}
      <p>Identificador de oferta selecionada: {f.selectedOffer===null?'Não informado':f.selectedOffer}</p>
      <p className="text-muted-foreground">Correspondência entre identificador e valor ainda não homologada.</p>
    </div>
    <dl className="space-y-2 border-t pt-3">
      <div className="flex justify-between gap-2"><dt>Aceite informado</dt><dd>{flag(f.accepted)}</dd></div>
      <div className="flex justify-between gap-2"><dt>Repasse concluído (informado)</dt><dd>{flag(f.payoutCompleted)}</dd></div>
      <div className="flex justify-between gap-2"><dt>Repasse anterior à cessão (informado)</dt><dd>{flag(f.payoutBeforeAssignment)}</dd></div>
      <div className="flex justify-between gap-2"><dt>Assinatura do contrato</dt><dd>Não verificada</dd></div>
      <div className="flex justify-between gap-2"><dt>Receita reconhecida</dt><dd>Não apurada</dd></div>
    </dl>
    <p className="text-muted-foreground">Os indicadores de origem não comprovam assinatura, pagamento ou resultado financeiro. Nenhuma ação de negociação habilitada.</p>
  </section>;
}
