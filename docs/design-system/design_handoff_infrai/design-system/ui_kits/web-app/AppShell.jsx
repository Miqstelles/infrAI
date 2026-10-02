(()=>{
const {Logo,IconButton}=window.DS;
function NavItem({icon,label,active,onClick}){const [h,setH]=React.useState(false);return (
  <button type="button" onClick={onClick} onMouseEnter={()=>setH(true)} onMouseLeave={()=>setH(false)} style={{display:'flex',alignItems:'center',gap:10,height:38,padding:'0 12px',border:'none',borderRadius:10,cursor:'pointer',width:'100%',textAlign:'left',
    background:active?'var(--surface-card)':h?'var(--sand-100)':'transparent',boxShadow:active?'var(--shadow-xs)':'none',color:active?'var(--text-primary)':'var(--text-secondary)',fontFamily:'var(--font-body)',fontSize:14,fontWeight:active?600:500}}>
    <i className={'icon-'+icon} style={{fontSize:17,color:active?'var(--brand)':'inherit'}}></i>{label}</button>);}
function AppShell({route,go,title,actions,children}){
  return (
    <div style={{display:'flex',minHeight:'100vh'}}>
      <aside style={{width:'var(--sidebar-w)',flex:'none',borderRight:'1px solid var(--border-default)',padding:'20px 14px',display:'flex',flexDirection:'column',gap:24,background:'var(--bg-app)',position:'sticky',top:0,height:'100vh'}}>
        <div style={{padding:'0 8px'}}><Logo size={28}/></div>
        <nav style={{display:'flex',flexDirection:'column',gap:2}}>
          <NavItem icon="sparkles" label="Nova recomendação" active={route==='new'} onClick={()=>go('new')}/>
          <NavItem icon="layers" label="Recomendações" active={route==='history'||route==='result'} onClick={()=>go('history')}/>
          <NavItem icon="github" label="Repositórios" onClick={()=>{}}/>
          <NavItem icon="settings" label="Configurações" onClick={()=>{}}/>
        </nav>
        <div style={{marginTop:'auto',display:'flex',alignItems:'center',gap:10,padding:'10px 8px',borderTop:'1px solid var(--border-default)'}}>
          <div style={{width:32,height:32,borderRadius:'50%',background:'var(--terra-100)',color:'var(--terra-700)',display:'flex',alignItems:'center',justifyContent:'center',fontWeight:600,fontSize:13}}>ER</div>
          <div style={{flex:1,minWidth:0}}><div style={{fontSize:13,fontWeight:600}}>Enzo Rodrigues</div><div style={{fontSize:12,color:'var(--text-muted)'}}>Plano gratuito</div></div>
          <IconButton icon="log-out" label="Sair" size="sm" onClick={()=>go('login')}/>
        </div>
      </aside>
      <main style={{flex:1,minWidth:0,display:'flex',flexDirection:'column'}}>
        <header style={{height:64,display:'flex',alignItems:'center',justifyContent:'space-between',gap:16,padding:'0 32px',borderBottom:'1px solid var(--border-default)',background:'var(--surface-muted)'}}>
          <h1 style={{fontSize:18,fontWeight:600}}>{title}</h1>
          <div style={{display:'flex',gap:8}}>{actions}</div>
        </header>
        <div style={{padding:32,maxWidth:'var(--content-max)',width:'100%'}}>{children}</div>
      </main>
    </div>);
}
window.AppShell=AppShell;
})();
