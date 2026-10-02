(()=>{
const {Tabs,Card,Badge,Button,CodeBlock,Dialog,Toast,Tooltip}=window.DS;
const SERVICES=[
  {icon:'server',name:'Aplicação web',svc:'Vercel · Hobby → Pro',cost:'20,00',why:'Next.js com renderização no servidor e deploy por branch.'},
  {icon:'database',name:'Banco de dados',svc:'Amazon RDS PostgreSQL · db.t4g.micro',cost:'14,60',why:'Carga transacional baixa; 20 GB cobrem catálogo e pedidos no primeiro ano.'},
  {icon:'hard-drive',name:'Arquivos',svc:'Amazon S3 + CloudFront',cost:'4,10',why:'Fotos dos produtos com cache na borda, cerca de 50 GB/mês de saída.'},
  {icon:'network',name:'Rede',svc:'Route 53 · 1 zona hospedada',cost:'0,50',why:'Domínio próprio e certificados gerenciados.'}];
const PROVIDERS=[{id:'aws',name:'AWS + Vercel',cost:'39,20',note:'Recomendado',tone:'brand'},{id:'ger',name:'Hospedagem gerenciada',cost:'45,00',note:'Menos configuração',tone:'neutral'},{id:'vps',name:'VPS única',cost:'12,00',note:'Exige manutenção',tone:'warning'}];
const TF='# Gerado pelo infrAI · não aplicado automaticamente\nterraform {\n  required_providers {\n    aws = { source = "hashicorp/aws", version = "~> 5.0" }\n  }\n}\n\nprovider "aws" {\n  region = "sa-east-1"\n}\n\nresource "aws_db_instance" "main" {\n  identifier        = "loja-online-db"\n  engine            = "postgres"\n  instance_class    = "db.t4g.micro"\n  allocated_storage = 20\n}\n\nresource "aws_s3_bucket" "assets" {\n  bucket = "loja-online-assets"\n}';
function RecommendationResult(){
  const [tab,setTab]=React.useState('arq');const [pick,setPick]=React.useState('aws');
  const [dlg,setDlg]=React.useState(false);const [toast,setToast]=React.useState(null);
  const open=()=>{setDlg(false);setToast('pr');setTimeout(()=>setToast(null),3200);};
  return (
    <div style={{display:'flex',flexDirection:'column',gap:24}}>
      <div style={{display:'flex',alignItems:'flex-end',justifyContent:'space-between',gap:20,flexWrap:'wrap'}}>
        <div style={{display:'flex',flexDirection:'column',gap:8}}>
          <div style={{display:'flex',gap:6}}><Badge tone="success" dot>Terraform validado</Badge><Tooltip content="Preços de referência coletados em 21/09/2026"><Badge tone="warning">Estimativa</Badge></Tooltip></div>
          <h2 style={{fontSize:28,fontWeight:600,letterSpacing:'-0.02em'}}>loja-online</h2>
          <span style={{fontSize:14,color:'var(--text-secondary)'}}>Next.js · PostgreSQL · Prisma · 1 mil a 10 mil usuários/mês</span>
        </div>
        <div style={{display:'flex',alignItems:'center',gap:20}}>
          <div style={{textAlign:'right'}}><div style={{fontSize:12,color:'var(--text-muted)'}}>Custo mensal estimado</div><div style={{fontFamily:'var(--font-display)',fontSize:32,fontWeight:600,letterSpacing:'-0.03em'}}>US$ 39,20</div></div>
          <div style={{display:'flex',gap:8}}><Button variant="secondary" iconLeft="download">Baixar ZIP</Button><Button iconLeft="git-pull-request" onClick={()=>setDlg(true)}>Abrir pull request</Button></div>
        </div>
      </div>
      <Tabs value={tab} onChange={setTab} items={[{id:'arq',label:'Arquitetura'},{id:'custo',label:'Comparar provedores',count:3},{id:'tf',label:'Terraform',count:4}]}/>
      {tab==='arq'&&<div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(300px,1fr))',gap:14}}>
        {SERVICES.map(s=><Card key={s.name} title={<span style={{display:'inline-flex',gap:10,alignItems:'center'}}><i className={'icon-'+s.icon} style={{color:'var(--brand)',fontSize:18}}></i>{s.name}</span>} subtitle={s.svc}
          actions={<span style={{fontFamily:'var(--font-display)',fontWeight:600,fontSize:15}}>US$ {s.cost}</span>}>
          <p style={{margin:0,fontSize:14,lineHeight:1.5,color:'var(--text-secondary)'}}>{s.why}</p></Card>)}
      </div>}
      {tab==='custo'&&<div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:14}}>
        {PROVIDERS.map(p=><Card key={p.id} interactive selected={pick===p.id} onClick={()=>setPick(p.id)} title={p.name} actions={<Badge tone={p.tone}>{p.note}</Badge>}>
          <div style={{fontFamily:'var(--font-display)',fontSize:28,fontWeight:600,letterSpacing:'-0.03em'}}>US$ {p.cost}<span style={{fontFamily:'var(--font-body)',fontSize:13,fontWeight:400,color:'var(--text-muted)'}}> /mês</span></div></Card>)}
      </div>}
      {tab==='tf'&&<div style={{display:'grid',gridTemplateColumns:'220px minmax(0,1fr)',gap:14}}>
        <Card padding={12}><div style={{display:'flex',flexDirection:'column',gap:2,fontFamily:'var(--font-mono)',fontSize:13}}>
          {['main.tf','database.tf','storage.tf','variables.tf'].map((f,i)=><div key={f} style={{padding:'8px 10px',borderRadius:8,background:i===0?'var(--brand-subtle)':'transparent',color:i===0?'var(--terra-700)':'var(--text-secondary)'}}>infra/{f}</div>)}
        </div></Card>
        <CodeBlock filename="infra/main.tf" code={TF}/>
      </div>}
      <Dialog open={dlg} onClose={()=>setDlg(false)} title="Abrir pull request?" description="Criaremos a branch infrai/terraform em enzo/loja-online com a pasta infra/ e um relatório das alterações. Nada será aplicado na sua conta."
        footer={<><Button variant="ghost" onClick={()=>setDlg(false)}>Cancelar</Button><Button iconLeft="git-pull-request" onClick={open}>Abrir pull request</Button></>}/>
      {toast&&<div style={{position:'fixed',right:24,bottom:24,zIndex:200}}><Toast tone="success" title="Pull request aberto" description="enzo/loja-online #12 · infrai/terraform" onClose={()=>setToast(null)}/></div>}
    </div>);
}
window.RecommendationResult=RecommendationResult;
})();
