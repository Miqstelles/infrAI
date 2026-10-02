(()=>{
const {Card,Badge,Tabs,Input}=window.DS;
const ROWS=[
  {name:'loja-online',stack:'Next.js · PostgreSQL · Prisma',cost:'39,20',date:'28/09/2026',st:['success','Validado'],origin:'Nova ideia'},
  {name:'api-agendamentos',stack:'NestJS · PostgreSQL',cost:'22,80',date:'24/09/2026',st:['brand','PR aberto'],origin:'enzo/api-agendamentos'},
  {name:'portfolio-joaquin',stack:'Next.js estático',cost:'0,00',date:'19/09/2026',st:['success','Validado'],origin:'Nova ideia'},
  {name:'bot-discord',stack:'Node.js · Redis',cost:'6,00',date:'15/09/2026',st:['danger','Falhou'],origin:'miqueias/bot-discord'}];
function HistoryScreen({onOpen}){
  const [f,setF]=React.useState('all');
  return (
    <div style={{display:'flex',flexDirection:'column',gap:20}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:16}}>
        <Tabs variant="pill" value={f} onChange={setF} items={[{id:'all',label:'Todas',count:4},{id:'ideia',label:'Novas ideias'},{id:'repo',label:'Repositórios'}]}/>
        <Input icon="search" placeholder="Buscar projeto" style={{width:260}}/>
      </div>
      <div style={{display:'flex',flexDirection:'column',gap:10}}>
        {ROWS.filter(r=>f==='all'||(f==='ideia'?r.origin==='Nova ideia':r.origin!=='Nova ideia')).map(r=>
          <Card key={r.name} interactive padding={18} onClick={onOpen}>
            <div style={{display:'grid',gridTemplateColumns:'minmax(0,2fr) minmax(0,1.4fr) 110px 120px 110px',alignItems:'center',gap:16}}>
              <div style={{display:'flex',flexDirection:'column',gap:2,minWidth:0}}><span style={{fontFamily:'var(--font-mono)',fontSize:14,fontWeight:500}}>{r.name}</span><span style={{fontSize:13,color:'var(--text-secondary)'}}>{r.stack}</span></div>
              <span style={{fontSize:13,color:'var(--text-secondary)',display:'inline-flex',gap:6,alignItems:'center'}}><i className={r.origin==='Nova ideia'?'icon-sparkles':'icon-github'}></i>{r.origin}</span>
              <span style={{fontFamily:'var(--font-display)',fontWeight:600}}>US$ {r.cost}</span>
              <Badge tone={r.st[0]} dot>{r.st[1]}</Badge>
              <span style={{fontSize:13,color:'var(--text-muted)',textAlign:'right'}}>{r.date}</span>
            </div>
          </Card>)}
      </div>
    </div>);
}
window.HistoryScreen=HistoryScreen;
})();
