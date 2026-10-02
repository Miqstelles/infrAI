import React from 'react';
const T={neutral:['var(--sand-100)','var(--sand-700)','var(--sand-500)'],brand:['var(--brand-subtle)','var(--terra-700)','var(--brand)'],
  success:['var(--success-bg)','var(--success-fg)','var(--success)'],warning:['var(--warning-bg)','var(--warning-fg)','var(--warning)'],
  danger:['var(--danger-bg)','var(--danger-fg)','var(--danger)'],info:['var(--info-bg)','var(--info-fg)','var(--info)'],
  dark:['var(--surface-inverse)','var(--text-on-dark)','var(--brand-on-dark)']};
export function Badge({tone='neutral',dot=false,children,style}){
  const t=T[tone]||T.neutral;
  return (
    <span style={{display:'inline-flex',alignItems:'center',gap:6,height:22,padding:'0 8px',borderRadius:'var(--radius-pill)',background:t[0],color:t[1],
      fontSize:12,fontWeight:600,whiteSpace:'nowrap',lineHeight:1,...style}}>
      {dot&&<span style={{width:6,height:6,borderRadius:'50%',background:t[2]}}/>}
      {children}
    </span>);
}
