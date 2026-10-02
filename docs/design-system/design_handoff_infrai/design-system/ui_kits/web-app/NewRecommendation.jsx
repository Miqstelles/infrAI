(()=>{
const {Stepper,Radio,Input,Select,Checkbox,Tag,Button,Card,Switch}=window.DS;
const STACK=['Next.js','React','NestJS','Express','PostgreSQL','MySQL','Redis','Prisma','Supabase'];
function NewRecommendation({onDone}){
  const [step,setStep]=React.useState(0);
  const [origin,setOrigin]=React.useState('ideia');
  const [stack,setStack]=React.useState(['Next.js','PostgreSQL','Prisma']);
  const [loading,setLoading]=React.useState(false);
  const toggle=s=>setStack(a=>a.includes(s)?a.filter(x=>x!==s):[...a,s]);
  const next=()=>{if(step<3)return setStep(step+1);setLoading(true);setTimeout(()=>{setLoading(false);onDone();},1400);};
  const H=({t,d})=><div style={{display:'flex',flexDirection:'column',gap:6}}><h2 style={{fontSize:22,fontWeight:600}}>{t}</h2><p style={{margin:0,fontSize:14,color:'var(--text-secondary)'}}>{d}</p></div>;
  return (
    <div style={{maxWidth:760,display:'flex',flexDirection:'column',gap:28}}>
      <Stepper steps={['Ponto de partida','Produto','Requisitos','Revisão']} current={step}/>
      <Card padding={28}>
        <div style={{display:'flex',flexDirection:'column',gap:22}}>
        {step===0&&<>
          <H t="Como você quer começar?" d="Os dois caminhos terminam em uma recomendação com estimativa de custo e pacote Terraform."/>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}}>
            <Radio card checked={origin==='ideia'} onChange={()=>setOrigin('ideia')} label="Tenho uma ideia" description="Descreva o produto sem código. Geramos um novo projeto com Better-T-Stack."/>
            <Radio card checked={origin==='codigo'} onChange={()=>setOrigin('codigo')} label="Já tenho código" description="Conecte um repositório pelo GitHub App ou envie um ZIP para análise estática."/>
          </div>
          {origin==='codigo'&&<div style={{display:'grid',gridTemplateColumns:'2fr 1fr',gap:12}}><Input label="Repositório" icon="github" mono defaultValue="enzo/loja-online"/><Input label="Branch" icon="git-branch" mono defaultValue="main"/></div>}
        </>}
        {step===1&&<>
          <H t="Conte sobre o produto" d="Linguagem natural. Quanto mais contexto, melhor a recomendação."/>
          <Input label="Nome do projeto" mono defaultValue="loja-online"/>
          <Input label="Descrição" multiline rows={4} defaultValue="Loja virtual de produtos artesanais com catálogo, carrinho, pagamento via Pix e painel administrativo para o vendedor."/>
          <div style={{display:'flex',flexDirection:'column',gap:8}}><span style={{fontSize:13,fontWeight:600}}>Stack</span>
            <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>{STACK.map(s=><Tag key={s} selected={stack.includes(s)} onClick={()=>toggle(s)}>{s}</Tag>)}</div></div>
        </>}
        {step===2&&<>
          <H t="Requisitos" d="Usamos essas respostas para dimensionar os recursos sem superprovisionar."/>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:14}}>
            <Select label="Público estimado" defaultValue="b" options={[{value:'a',label:'Até 1 mil usuários/mês'},{value:'b',label:'1 mil a 10 mil'},{value:'c',label:'10 mil a 100 mil'}]}/>
            <Select label="Orçamento mensal" defaultValue="b" options={[{value:'a',label:'Até US$ 20'},{value:'b',label:'US$ 20 a 100'},{value:'c',label:'Acima de US$ 100'}]}/>
          </div>
          <div style={{display:'flex',flexDirection:'column',gap:12}}>
            <Checkbox label="Banco de dados relacional" description="Pedidos, clientes e catálogo" defaultChecked/>
            <Checkbox label="Armazenamento de arquivos" description="Fotos dos produtos" defaultChecked/>
            <Checkbox label="Picos sazonais de acesso" description="Datas comemorativas e promoções"/>
          </div>
        </>}
        {step===3&&<>
          <H t="Revisão" d="Confira antes de gerar. Nada é provisionado na sua conta de nuvem."/>
          <div style={{display:'grid',gridTemplateColumns:'140px 1fr',rowGap:10,fontSize:14}}>
            <span style={{color:'var(--text-muted)'}}>Ponto de partida</span><span>{origin==='ideia'?'Nova ideia (Better-T-Stack)':'Repositório existente'}</span>
            <span style={{color:'var(--text-muted)'}}>Projeto</span><span style={{fontFamily:'var(--font-mono)'}}>loja-online</span>
            <span style={{color:'var(--text-muted)'}}>Stack</span><span>{stack.join(', ')}</span>
            <span style={{color:'var(--text-muted)'}}>Público</span><span>1 mil a 10 mil usuários/mês</span>
            <span style={{color:'var(--text-muted)'}}>Orçamento</span><span>US$ 20 a 100 por mês</span>
          </div>
          <Switch label="Comparar com hospedagem gerenciada e VPS" defaultChecked/>
        </>}
        </div>
      </Card>
      <div style={{display:'flex',justifyContent:'space-between'}}>
        <Button variant="ghost" iconLeft="arrow-left" disabled={step===0} onClick={()=>setStep(step-1)}>Voltar</Button>
        <Button iconRight={step<3?'arrow-right':'sparkles'} loading={loading} onClick={next}>{step<3?'Continuar':loading?'Gerando recomendação':'Gerar recomendação'}</Button>
      </div>
    </div>);
}
window.NewRecommendation=NewRecommendation;
})();
