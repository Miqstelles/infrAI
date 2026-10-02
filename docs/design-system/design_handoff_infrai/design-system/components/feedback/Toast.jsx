import React from 'react';
function Icon({name,size}){return React.createElement('i',{className:'icon-'+name,'aria-hidden':true,style:{fontSize:size||16,lineHeight:1,display:'inline-flex'}});}

const T={success:['circle-check','var(--success)'],danger:['circle-alert','var(--danger)'],warning:['triangle-alert','var(--warning)'],info:['info','var(--info)'],neutral:['bell','var(--brand-on-dark)']};
export function Toast({tone='success',title,description,action,onClose,style}){
  const t=T[tone]||T.neutral;
  return (
    <div role="status" style={{display:'flex',gap:12,alignItems:'flex-start',width:360,maxWidth:'100%',padding:'14px 14px 14px 16px',background:'var(--surface-inverse)',color:'var(--text-on-dark)',borderRadius:'var(--radius-lg)',boxShadow:'var(--shadow-lg)',...style}}>
      <span style={{color:t[1],display:'inline-flex',paddingTop:1}}><Icon name={t[0]} size={18}/></span>
      <div style={{flex:1,display:'flex',flexDirection:'column',gap:2,minWidth:0}}>
        <div style={{fontSize:14,fontWeight:600}}>{title}</div>
        {description&&<div style={{fontSize:13,color:'var(--sand-300)',lineHeight:1.45}}>{description}</div>}
        {action&&<div style={{marginTop:6}}>{action}</div>}
      </div>
      {onClose&&<button type="button" aria-label="Fechar" onClick={onClose} style={{border:'none',background:'transparent',color:'var(--sand-400)',cursor:'pointer',display:'inline-flex',padding:2}}><Icon name="x" size={16}/></button>}
    </div>);
}
