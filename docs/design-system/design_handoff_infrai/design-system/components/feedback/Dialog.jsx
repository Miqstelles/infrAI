import React from 'react';
function Icon({name,size}){return React.createElement('i',{className:'icon-'+name,'aria-hidden':true,style:{fontSize:size||16,lineHeight:1,display:'inline-flex'}});}

export function Dialog({open=true,title,description,children,footer,onClose,width=480,inline=false}){
  if(!open)return null;
  const box=(
    <div role="dialog" aria-modal="true" style={{width:'100%',maxWidth:width,background:'var(--surface-card)',borderRadius:'var(--radius-xl)',boxShadow:'var(--shadow-lg)',display:'flex',flexDirection:'column'}}>
      <div style={{display:'flex',alignItems:'flex-start',gap:12,padding:'20px 20px 0 24px'}}>
        <div style={{flex:1,display:'flex',flexDirection:'column',gap:6,paddingTop:4}}>
          <div style={{fontFamily:'var(--font-display)',fontSize:18,fontWeight:600,letterSpacing:'-0.015em'}}>{title}</div>
          {description&&<div style={{fontSize:14,color:'var(--text-secondary)',lineHeight:1.5}}>{description}</div>}
        </div>
        {onClose&&<button type="button" aria-label="Fechar" onClick={onClose} style={{width:32,height:32,border:'none',borderRadius:8,background:'transparent',color:'var(--text-muted)',cursor:'pointer',display:'inline-flex',alignItems:'center',justifyContent:'center'}}><Icon name="x" size={18}/></button>}
      </div>
      {children&&<div style={{padding:'16px 24px 0'}}>{children}</div>}
      {footer&&<div style={{display:'flex',justifyContent:'flex-end',gap:8,padding:24}}>{footer}</div>}
      {!footer&&<div style={{height:24}}/>}
    </div>);
  if(inline)return box;
  return <div onClick={e=>{if(e.target===e.currentTarget&&onClose)onClose();}} style={{position:'fixed',inset:0,background:'rgba(34,23,21,.45)',display:'flex',alignItems:'center',justifyContent:'center',padding:24,zIndex:100}}>{box}</div>;
}
