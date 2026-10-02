(()=>{
const {Logo,Button,Input}=window.DS;
function LoginScreen({onLogin}){
  return (
    <div style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) minmax(0,1fr)',minHeight:'100vh'}}>
      <div style={{background:'var(--bg-dark)',color:'var(--text-on-dark)',padding:48,display:'flex',flexDirection:'column',justifyContent:'space-between'}}>
        <Logo tone="inverse" size={32}/>
        <div style={{display:'flex',flexDirection:'column',gap:16,maxWidth:440}}>
          <h2 style={{fontSize:40,fontWeight:600,letterSpacing:'-0.03em',color:'#fff'}}>Infraestrutura na medida do seu produto.</h2>
          <p style={{margin:0,fontSize:16,lineHeight:1.55,color:'var(--sand-300)'}}>Descreva sua ideia ou conecte um repositório. O infrAI recomenda a arquitetura, estima o custo mensal e entrega o Terraform validado.</p>
        </div>
        <div style={{fontSize:12,color:'var(--sand-500)'}}>IFSP · Campus Hortolândia · 2026</div>
      </div>
      <div style={{display:'flex',alignItems:'center',justifyContent:'center',padding:48,background:'var(--surface-card)'}}>
        <form onSubmit={e=>{e.preventDefault();onLogin();}} style={{width:'100%',maxWidth:360,display:'flex',flexDirection:'column',gap:16}}>
          <div style={{display:'flex',flexDirection:'column',gap:6,marginBottom:8}}>
            <h1 style={{fontSize:28,fontWeight:600}}>Entrar</h1>
            <span style={{fontSize:14,color:'var(--text-secondary)'}}>Acesse seu histórico de recomendações.</span>
          </div>
          <Button variant="dark" iconLeft="github" fullWidth size="lg" onClick={onLogin}>Continuar com GitHub</Button>
          <div style={{display:'flex',alignItems:'center',gap:12,fontSize:12,color:'var(--text-muted)'}}><span style={{flex:1,height:1,background:'var(--border-default)'}}></span>ou com e-mail<span style={{flex:1,height:1,background:'var(--border-default)'}}></span></div>
          <Input label="E-mail" icon="mail" placeholder="voce@email.com" defaultValue="enzo@aluno.ifsp.edu.br"/>
          <Input label="Senha" icon="lock" type="password" defaultValue="12345678"/>
          <Button type="submit" fullWidth size="lg">Entrar</Button>
          <span style={{fontSize:13,color:'var(--text-secondary)',textAlign:'center'}}>Não tem conta? <a href="#">Criar conta</a></span>
        </form>
      </div>
    </div>);
}
window.LoginScreen=LoginScreen;
})();
