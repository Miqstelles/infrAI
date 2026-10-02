# Handoff: infrAI — fluxo completo (login → aprovação de infra)

## Overview
infrAI é um sistema web que recomenda infraestrutura em nuvem. O usuário descreve uma ideia (sem código) ou importa um repositório do GitHub. A IA analisa, propõe uma arquitetura (system design), lista os recursos com custo mensal estimado e pede aprovação. Antes de aprovar, o usuário pode pedir mudanças à IA. Depois da aprovação, o sistema entrega o Terraform validado (download ou pull request). Nada é provisionado automaticamente na conta do usuário.

Este pacote cobre 5 telas (login/cadastro, inicial, ideia, código, aprovação) em light e dark mode, mais o design system completo.

## About the Design Files
Os arquivos deste pacote são **referências de design criadas em HTML**: protótipos que mostram a aparência e o comportamento esperados. **Não são código de produção para copiar.** A tarefa é **recriar estes designs no ambiente do codebase alvo** (React, Next.js etc.), usando os padrões e bibliotecas já estabelecidos. Se ainda não existir um codebase, sugerimos **Next.js + React + TypeScript + Tailwind ou CSS Modules**, com os tokens deste pacote como variáveis CSS.

- `prototype/FluxoCompleto.dc.html` — protótipo navegável completo. É a fonte da verdade para layout, cópia e comportamento. Abra no navegador (precisa de `support.js` na mesma pasta). O template fica dentro de `<x-dc>` e a lógica na classe `Component` no `<script data-dc-script>`.
- `prototype/Telas Escolhidas.dc.html` — as 5 telas estáticas, light e dark, lado a lado.
- `design-system/` — tokens, componentes React de referência, logo e guidelines.

## Fidelity
**High-fidelity.** As cores, tipografia, espaçamentos, raios e textos são finais. Recrie a interface fielmente.

---

## Design Tokens

### Cores (light / dark)
| Token | Light | Dark | Uso |
|---|---|---|---|
| --bg | #F7F3F0 | #1A1210 | fundo do app |
| --bg-soft | #FCFAF8 | #1E1513 | área principal, headers |
| --side | #F2EDEA | #160F0D | sidebar |
| --card | #FFFFFF | #251B18 | cards, inputs |
| --sunken | #EFE9E5 | #2E2320 | bolha do usuário, trilhos de progresso, botão desativado |
| --hover | #E7E0DC | #342825 | hover de item de lista |
| --line | #E2D9D4 | #3A2D29 | bordas |
| --line-soft | #EFE9E5 | #2E2320 | divisórias internas |
| --line-strong | #CBBFB9 | #54443F | conectores do diagrama, radios vazios, bordas tracejadas |
| --ink | #2A1D1A | #F3ECE8 | texto principal |
| --ink-2 | #4A3F3B | #DCD1CC | texto forte secundário |
| --ink-3 | #665A54 | #B3A59F | texto secundário |
| --ink-4 | #857770 | #94857E | rótulos, metadados |
| --ink-5 | #A89A93 | #75665F | placeholder, desativado |
| --brand | #C8553D | #C8553D | botão primário, seleção, foco |
| --brand-ink | #AC4430 | #E57A62 | texto/ícone em cor de marca |
| --brand-soft | #FBF1EE | #3A211B | fundo de item selecionado |
| --brand-soft-ink | #8B3526 | #F0A592 | texto em fundo brand-soft |
| --avatar / --avatar-ink | #F6DFD8 / #8B3526 | #3A211B / #F0A592 | avatar |
| --success / -bg / -ink | #2F8A5B / #EAF5EF / #1F6442 | #4CC48A / #15291F / #7FD1A6 | |
| --warn-bg / -ink | #FBF3E4 / #855712 | #2E2414 / #E3B26A | |
| --danger-bg / -ink | #FBECEC / #8A1F2A | #331A1C / #F0959C | |
| --btn-dark / -ink | #2A1D1A / #FFFFFF | #F3ECE8 / #1A1210 | botão GitHub (invertido no dark) |
| --panel | #C8553D | #8B3526 | painel lateral do login |
| --panel-cloud | #D46A52 | #97402F | nuvem decorativa do painel |
| --panel-sub | #FBE3DC | #F3CFC4 | subtítulos no painel |
| --ring | rgba(200,85,61,.18) | rgba(229,122,98,.22) | halo de foco/seleção (4px) |
| --shadow | rgba(42,29,26,.08) | rgba(0,0,0,.35) | |
| --overlay | rgba(34,23,21,.45) | rgba(0,0,0,.6) | fundo do modal |
| --grid | #E2D9D4 | #2E2320 | pontos do fundo do diagrama |
| --code-bg | #221715 | #120C0B | bloco de código |
| --code-fg / comment / key / str | #F3E9E4 / #8F7F78 / #E57A62 / #E3B26A | iguais | |

### Tipografia
- **Sora** (títulos, logotipo, números de custo): 600; tracking de −0,015em a −0,035em.
- **IBM Plex Sans** (interface e corpo): 400, 500 e 600.
- **IBM Plex Mono** (nomes de projeto, repositório, branch, specs, código, rótulos em caixa alta com tracking de 0,08em).
- Escala usada: 11, 12, 13, 14, 15, 16, 17, 18, 22, 24, 28, 30, 32, 36, 38 e 40px.
- Line-heights: corpo 1,5 a 1,6; títulos 1,1 a 1,15.

### Espaçamento, raios e sombras
- Espaçamento com base de 4px: 4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48 e 56px.
- Raios:
  - 5 a 7px: chips de stack e checkbox
  - 8 a 10px: botões e inputs
  - 12px: nós do diagrama
  - 14 a 16px: cards
  - 18 a 20px: caixa de chat e modal
  - 999px: pills
- Sombras:
  - card de input: `0 10px 28px var(--shadow)`
  - modal: `0 20px 44px rgba(0,0,0,.25)`
  - seleção: `0 0 0 4px var(--ring)`

### Ícones
Usamos **Lucide** com traço de 2px. No protótipo, a fonte é `lucide-static@0.460.0`. Nomes usados: github, mail, lock, check, square-pen, log-out, sun, moon, paperclip, arrow-up, arrow-right, arrow-left, folder-git-2, history, sparkles, sliders-horizontal, monitor, server, cpu, database, layers, key-round, x, loader-circle, circle-check, circle, search, git-branch, chevron-down, folder, file-code, webhook, image, clock, users, globe, hard-drive, container, flask-conical, copy, download, git-pull-request.

### Logo
A logo é uma nuvem fatiada: dois círculos mais uma base arredondada, cortados por duas faixas horizontais. O viewBox é 64×64:
```svg
<circle cx="22" cy="32" r="12"/><circle cx="37" cy="25" r="15"/><rect x="6" y="32" width="52" height="18" rx="9"/>
<!-- faixas recortadas: --> <rect x="4" y="33" width="56" height="3.5"/><rect x="4" y="41" width="56" height="3.5"/>
```
- Use máscara ou a cor do fundo nas faixas.
- O logotipo é "infr" + "AI", em Sora 600 com tracking de −0,035em. "AI" fica em --brand-ink.
- Os SVGs prontos estão em `design-system/assets/`.

---

## Screens / Views

### 1. Login / Cadastro (escolha 1c, formulário à direita)
- **Layout:** flex em linha, altura 100vh.
- **Painel esquerdo** (width 44%, max 620px, background --panel, padding 48px 56px, overflow hidden):
  - Topo: logo com nuvem branca de 30px e "infr" branco + "AI" em --panel-sub, em Sora 21px.
  - Nuvem decorativa de 520px em --panel-cloud, posicionada em right −140px e top −70px.
  - Rodapé:
    - Título "Três passos até a sua infraestrutura." em Sora 38px/1.15, branco.
    - 3 passos, cada um com um círculo branco de 30px e número em Sora 14px na cor #8B3526, título em 16px/600 branco e subtítulo em 14px --panel-sub.
    - Textos dos passos:
      1. "Conte sobre o produto" — "Uma ideia em texto ou um repositório do GitHub."
      2. "Revise a proposta" — "Arquitetura, recursos e custo mensal estimado."
      3. "Aprove e receba o Terraform" — "Validado, pronto para baixar ou abrir pull request."
- **Coluna direita** (flex 1, background --card, padding 32px 48px, overflow auto):
  - Topo à direita: "Já tem conta? **Entrar**" (no login: "Novo por aqui? **Criar conta**") e o botão de tema (36px, raio 10px, ícone moon/sun).
  - Formulário centralizado, max-width 420px, gap 18px:
    - Título em Sora 32px: "Criar conta" ou "Entrar".
    - Subtítulo em 15px --ink-3: "Grátis para projetos pessoais e acadêmicos." ou "Acesse suas recomendações e repositórios."
    - Botão GitHub: altura 46px, --btn-dark, texto "Cadastrar com GitHub" ou "Continuar com GitHub".
    - Divisor "ou preencha".
    - Campos (rótulo 13px/600, input de 44px, borda --line, raio 10px):
      - Nome: só no cadastro.
      - E-mail: placeholder "voce@email.com".
      - Senha: placeholder "Mínimo de 8 caracteres". No login, o rótulo mostra o link "Esqueci a senha" à direita.
    - Checkbox de termos (só no cadastro): 18px, --brand, texto "Li e aceito os Termos de uso e a Política de privacidade".
    - Botão primário: 48px, --brand, texto "Criar conta" ou "Entrar".
- **Comportamento:** o link do topo alterna entre login e cadastro. GitHub ou o botão primário levam à Tela inicial.

### 2. Tela inicial (escolha 2a), estilo chat de IA
- **Sidebar** (264px, --side, padding 16px 12px, gap 20px):
  - Logo com nuvem de 26px e logotipo em Sora 19px.
  - Botão "Nova recomendação": 40px, --card, ícone square-pen em --brand-ink.
  - "RECENTES" em mono 11px caixa alta, seguido da lista de projetos (itens de 36px, hover --hover). Clicar num recente abre a tela de Aprovação daquele projeto.
  - Rodapé: avatar "ER", "Enzo Rodrigues / Plano gratuito", botão de tema e botão de sair (volta ao login).
- **Estado vazio (main --bg-soft):**
  - Conteúdo centralizado: nuvem de 44px + "Boa tarde, Enzo" em Sora 40px.
  - Caixa de chat: max-width 720px, raio 20px, sombra. Contém um textarea de 3 linhas, 17px, com placeholder "Descreva o que você quer colocar no ar…". Na base ficam o botão de anexo (36px), o botão "Conectar repositório" (vai para a tela Código) e o botão de enviar (38px, circular). O enviar fica em --brand quando há texto e em --sunken quando vazio. Enter envia; Shift+Enter quebra linha.
  - Abaixo, chips pill de 40px: **"Já tenho o código"** (vai para a tela Código) e **"Retomar loja-online"** (abre a Aprovação). *Não existe chip "Tenho uma ideia": a ideia é digitada no campo.*
  - Nota "Nada é provisionado sem a sua aprovação." em 13px --ink-4.
- **Após enviar a ideia:**
  - Header de 60px com "Nova recomendação".
  - Bolha do usuário à direita: --sunken, raio 18px 18px 4px 18px.
  - Resposta da IA (nuvem de 30px como avatar): "Boa ideia. Quer que eu escolha a stack ou prefere definir você mesmo?"
  - Dois cards-radio lado a lado (raio 16px, padding 20px, radio vazio de 20px; no hover, borda --brand e fundo --brand-soft):
    - **"Deixar a IA decidir"** (ícone sparkles): "Escolho tudo com base na descrição e explico cada escolha na proposta." Inicia a análise na hora (tela 3, fase Análise).
    - **"Escolher minha stack"** (ícone sliders-horizontal): "Você define cada camada. Pode deixar alguma para a IA." Vai para a tela 3b (seleção de stack).
  - Linha abaixo: "Já tem código? **Importar repositório do GitHub**", com link para a tela Código.
  - Campo de resposta embaixo, com placeholder "Responda “decida por mim” ou “quero escolher”". Texto com "decid" inicia a análise; com "código/repo/github" vai para a tela Código; qualquer outra coisa vai para a 3b.

### 3. Tenho uma ideia (escolha 3b)
- **Header** (68px, --bg-soft, borda inferior):
  - Logo (clique volta à Inicial).
  - Stepper com as etapas "Ideia · Stack · Análise · Aprovação" e círculos de 24px:
    - concluída: --brand com ícone de check
    - atual: --ink com texto --bg
    - futura: --card com borda --line
    - conectores de 1px: --brand nas concluídas, --line no restante
  - À direita: botão de tema e "Sair".
- **Fase Stack** (conteúdo com max-width 1080px):
  - Título "Como definir a stack?" em Sora 30px, com a descrição da ideia abaixo.
  - Dois cards-radio: "Deixar a IA decidir" e "Escolher minha stack".
    - Selecionado: fundo --brand-soft, borda 1,5px --brand, radio com ponto de 9px.
  - Com "Escolher minha stack": grade de 3 colunas com 6 cards de camada (raio 14px, padding 18px). Cada card tem o título com ícone, o valor atual à direita e chips de 30px.
  - Opções por camada:
    - Frontend: Next.js, TanStack Router, React Router, Nuxt, SvelteKit
    - Backend: Hono, Express, Fastify, Elysia, API do Next
    - Runtime: Node.js, Bun, Workers
    - Banco de dados: PostgreSQL, MySQL, SQLite, MongoDB
    - ORM: Drizzle, Prisma
    - Autenticação: Better Auth, Nenhuma
  - Toda camada tem também o chip "IA decide" (borda tracejada, ícone sparkles).
  - Estado dos chips:
    - selecionado: --brand-soft, borda 1,5px --brand, texto --brand-soft-ink, peso 600
    - normal: borda 1px --line
  - Com "Deixar a IA decidir": um card explicativo no lugar da grade.
  - Footer de 76px: "Voltar" e "Continuar para análise" (primário).
- **Fase Análise:**
  - Card centralizado, max-width 640px.
  - Topo: nuvem de 44px, "Analisando seu projeto" e "Leva menos de um minuto."
  - Barra de progresso de 6px.
  - 4 etapas (pendente: ícone circle; atual: loader em --brand-ink; concluída: circle-check em --success):
    - "Lendo a descrição do produto"
    - "Definindo as camadas marcadas como “IA decide”"
    - "Dimensionando recursos para o público estimado"
    - "Calculando custo e montando o diagrama"
  - Abaixo, tags com a stack resolvida.
  - Avança uma etapa a cada aproximadamente 850ms. Ao terminar, espera 700ms e abre a Aprovação.

### 4. Já tenho o código (escolha 4b)
- **Header:** logo; nome do repositório em mono 15px + chip de branch "main"; à direita, botão de tema e "Cancelar".
- **Fase Escolher:**
  - Card com max-width 720px:
    - "Conectado como **enzo-rodrigues**" e o link "Gerenciar acesso".
    - Busca.
    - Lista de repositórios em linhas radio, com nome em mono 14px e metadado à direita. A linha selecionada fica em --brand-soft.
    - Rodapé: seletor de branch + "Indexar repositório" (primário).
- **Fase Indexando:**
  - Coluna esquerda (360px): árvore de arquivos com status por arquivo:
    - pendente: --ink-5
    - lendo: fundo --brand-soft + ícone loader
    - concluído: ícone check em --success
  - Contador "N / 1.284" no topo da árvore.
  - Card de progresso:
    - Título "Indexando a codebase", que muda para "Indexação concluída" ao terminar.
    - Percentual em Sora 36px na cor --brand-ink.
    - Barra de 8px.
    - 4 etapas: Clonar, Detectar stack, Indexar arquivos, Propor infra.
  - Dois cards:
    - **"Stack detectada"** (tags), visível a partir de 30%.
    - **"Sinais para a infra"** (webhook, upload de imagens, fila de e-mails), visível a partir de 60%.
    - Antes disso, cada card mostra um texto de "procurando…".
  - O progresso sobe 2% a cada 110ms. Em 100%, aparece "Ver proposta de infra" e, depois de 1,6s, a tela pula sozinha para a Aprovação.

### 5. Aprovar infraestrutura (escolha 5b)
- **Coluna do chat** (largura clamp(300px, 34vw, 440px), --bg-soft):
  - Header de 60px: voltar, nuvem, nome do projeto em mono e botão de tema.
  - Mensagens da IA (texto em 14px/1.6) podem ter um bloco de diff em mono 13px:
    - linhas "−" em --danger-bg / --danger-ink
    - linhas "+" em --success-bg / --success-ink
    - custo alinhado à direita
  - Mensagem inicial: "Proposta pronta para {projeto}. …" e "Total estimado: US$ 47,00 por mês. Peça qualquer ajuste antes de aprovar."
  - Enquanto a IA processa, aparece o indicador "Ajustando a proposta…".
  - Chips de sugestão (pill de 28px): "Deixar mais barato", "Adicionar staging", "Backup diário do banco". Cada chip some depois de aplicado.
  - Input "Pedir mudança à IA…".
- **Painel direito:**
  - Abas: Diagrama / Recursos (contador) / Terraform. A aba ativa tem borda inferior de 2px --brand.
  - Pill de status à direita: "Aguardando aprovação" em warn, que vira "Aprovada" em success.
  - **Diagrama:** área de 880×540, centralizada com `margin:auto` dentro de um contêiner com scroll. O fundo é um grid de pontos (radial-gradient com --grid a cada 20px).
    - Nós de 170×72 (raio 12px; ícone de 36px em --brand-soft; nome em 13px/600; spec em mono 11px, nowrap): Usuários → CloudFront → App Runner → (dentro da VPC tracejada "VPC · sa-east-1") RDS PostgreSQL, Secrets Manager e S3.
    - Conectores de 2px em --line-strong.
    - Nó alterado: borda 1,5px --brand, halo --ring, ícone em fundo --brand e badge "alterado".
    - O staging adiciona um nó "novo" e aumenta a VPC de 300 para 420px.
  - **Recursos:** tabela com as colunas Recurso / Serviço / Configuração / US$ por mês. Linhas alteradas ou novas levam uma tag.
  - **Terraform:** bloco de código com números de linha (comentários, palavras-chave e strings coloridos), gerado a partir do estado.
  - **Footer** (min-height 88px; quebra linha em telas estreitas):
    - "Custo mensal estimado" + total em Sora 28px.
    - Se houver mudança: delta em verde ou ocre + valor original riscado.
    - "{n} recursos · nada é aplicado na sua conta".
    - Botão "Aprovar infraestrutura" (46px).
- **Modal de aprovação** (overlay --overlay; card max 480px, raio 20px):
  - Ícone circle-check de 48px.
  - "Infraestrutura aprovada" e "{projeto} · US$ X por mês".
  - Checklist:
    - "Terraform gerado · N arquivos em infra/"
    - "terraform fmt e validate sem erros"
    - Origem código: "Dockerfile gerado…"; origem ideia: "Projeto inicial gerado com Better-T-Stack"
  - Botões:
    - Origem **código**: "Baixar ZIP" e "Abrir pull request".
    - Origem **ideia**: "Só o Terraform" e "Baixar projeto".
    - Ao clicar, aparece um banner de sucesso com o resultado.
  - Link "Voltar ao início".

## Interactions & Behavior
- Fluxo principal: Login → Inicial → (digita a ideia) → a IA pergunta → **Decidir** → Análise → Aprovação; ou **Escolher** → 3b → Análise → Aprovação.
- Fluxo de código: Inicial → "Já tenho o código" ou "Conectar repositório" → escolher repositório → Indexação → (automático) Aprovação.
- Pedidos de mudança (simulados no protótipo por palavra-chave; em produção, chamada à IA):
  - "barat / custo / econom / caro / menos / reduz": troca o App Runner (US$ 25,00) por ECS Fargate de 0,25 vCPU (US$ 9,80).
  - "staging / homolog / teste": adiciona staging. Custa US$ 12,50, ou US$ 4,90 se o Fargate já estiver aplicado.
  - "backup / snapshot / restaur": troca a retenção de backup do RDS de 7 para 30 dias (de US$ 14,60 para US$ 16,90).
  - Mudança já aplicada: "Essa mudança já está aplicada na proposta atual."
  - Pedido não reconhecido: a IA responde com orientação.
  - Cada mudança atualiza juntos o diagrama, a tabela, o Terraform e o total.
- O tema light/dark alterna pelo botão sol/lua presente em todas as telas.
- Transições: largura da barra de análise em 400ms. Hover nos cards/chips: borda --brand.

## State Management
```
screen: 'login' | 'home' | 'idea' | 'code' | 'approve'
theme: 'light' | 'dark'
authTab: 'signup' | 'login'
homeText, homeSent, sentText        // chat inicial
ideaMode: 'ai' | 'custom'
stack: { frontend, backend, runtime, db, orm, auth }  // valor ou 'ai'
ideaPhase: 'stack' | 'analysis'; analysisStep: 0..4
codePhase: 'pick' | 'index'; repo; progress: 0..100
origin: 'idea' | 'code' | 'recent'; project
changes: { cheaper, staging, backup }
msgs: [{ role, text, text2?, diff?: [sign,label,cost][], note? }]
draft, pending, tab: 'diagram'|'res'|'tf', approved, doneMsg
```
Os recursos, o total, o diff e o Terraform são derivados de `changes`. Em produção:
- Análise e indexação viram jobs assíncronos, com progresso via polling ou SSE.
- A lista de repositórios vem do GitHub App.
- Os preços vêm da tabela de referência.

### Dados base (US$ por mês)
| Recurso | Base |
|---|---|
| App Runner | 25,00 |
| RDS PostgreSQL db.t4g.micro | 14,60 |
| S3 + CloudFront | 4,10 |
| CloudWatch Logs | 2,00 |
| Secrets Manager | 0,80 |
| Route 53 | 0,50 |
| VPC | 0,00 |
| **Total** | **47,00** |

## Assets
- Logo: `design-system/assets/` (mark, mark-white, mark-ink, horizontal, horizontal-inverse, favicon).
- Fontes: Google Fonts (Sora, IBM Plex Sans, IBM Plex Mono).
- Ícones: Lucide.
- Não há imagens raster.

## Files
- `prototype/FluxoCompleto.dc.html`: protótipo navegável com toda a lógica. Leia a classe `Component` para ver estados e regras.
- `prototype/Telas Escolhidas.dc.html`: as telas estáticas em light e dark.
- `design-system/readme.md`: guia de marca, tom de voz e fundamentos visuais.
- `design-system/styles.css` e `tokens/*.css`: tokens em variáveis CSS.
- `design-system/components/**`: componentes React de referência (Button, IconButton, Input, Select, Checkbox, Radio, Switch, Card, Badge, Tag, CodeBlock, Tabs, Stepper, Dialog, Toast, Tooltip, Logo), cada um com `.d.ts` (props) e `.prompt.md` (uso).
- `design-system/guidelines/*.html`: cards de cores, tipografia, espaçamento, marca e ícones.
- `design-system/ui_kits/web-app/`: primeira versão do UI kit (anterior a estas telas).
- `design-system/infrAI Logo.dc.html`: prancha da logo final.
