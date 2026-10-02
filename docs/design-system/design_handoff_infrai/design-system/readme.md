# infrAI Design System

infrAI é um sistema web de recomendação de infraestrutura em nuvem (projeto da disciplina PSI3, TADS, IFSP Campus Hortolândia, 2026; equipe: Enzo Rodrigues, Miquéias Telles e Joaquin Esteban). O usuário descreve uma ideia sem código ou conecta um repositório existente; o sistema recomenda a arquitetura, estima o custo mensal, compara provedores e entrega um pacote Terraform validado (sem `terraform apply`). Público: desenvolvedores e pequenas equipes sem especialista em infraestrutura.

**Fontes:** documento "Planejamento do Projeto – Entrega Parcial" (colado no chat) e a exploração de logo feita neste projeto (`infrAI Logo.dc.html`, conceito 1g, cor 3a). Não há codebase nem Figma; componentes e UI kit foram criados do zero a partir do escopo.

## Índice
- `styles.css` — ponto de entrada (só `@import`).
- `tokens/` — `fonts.css`, `colors.css`, `typography.css`, `spacing.css`, `base.css`.
- `assets/` — `logo-mark.svg`, `logo-mark-white.svg`, `logo-mark-ink.svg`, `logo-horizontal.svg`, `logo-horizontal-inverse.svg`, `favicon.svg`.
- `guidelines/` — cards de fundamentos (cores, tipografia, espaçamento, marca, ícones).
- `components/` — `brand/Logo`, `actions/Button, IconButton`, `forms/Input, Select, Checkbox, Radio, Switch`, `display/Card, Badge, Tag, CodeBlock`, `navigation/Tabs, Stepper`, `feedback/Dialog, Toast, Tooltip`.
- `ui_kits/web-app/` — protótipo navegável: login, formulário guiado, resultado, histórico.
- `infrAI Logo.dc.html` — prancha da logo final.
- `SKILL.md` — versão Agent Skill.

**Intentional additions** (além do conjunto padrão): `Logo` (marca), `CodeBlock` (prévia do Terraform gerado), `Stepper` (formulário guiado em etapas).

## Content fundamentals
- Idioma: português do Brasil. Termos técnicos consagrados ficam em inglês (Terraform, branch, pull request, deploy, egress).
- Trata o usuário por **você**; o sistema fala em 1ª pessoa do plural quando age ("Criaremos a branch…").
- Tom sóbrio, direto e técnico sem jargão desnecessário. Frases curtas que explicam o que acontece e o que **não** acontece ("Nada é provisionado na sua conta de nuvem").
- Sentence case em títulos, botões e rótulos. Botões com verbo no infinitivo: "Gerar recomendação", "Baixar Terraform", "Abrir pull request".
- Valores: moeda sempre com unidade e período ("US$ 39,20 /mês"), vírgula decimal. Estimativas sempre sinalizadas (badge "Estimativa" + data da tabela de preços).
- Sem emoji. Sem exclamações.
- Nome do produto sempre **infrAI** (i minúsculo, AI maiúsculo).

## Visual foundations
- **Cor:** terracota `#C8553D` é a única cor de marca; usada em ação primária, foco, seleção, ícones de serviço e no "AI". Em fundo escuro, `#E57A62`. Neutros "areia" quentes (`#F7F3F0` fundo do app, `#2A1D1A` texto). Semânticas: verde, ocre, vermelho, azul, sempre em pares fundo claro + texto escuro.
- **Tipografia:** Sora 600 para títulos, logotipo e números de custo (tracking negativo). IBM Plex Sans para interface e corpo. IBM Plex Mono para código, nomes de recurso, repositório/branch e rótulos técnicos em caixa alta.
- **Espaçamento:** base 4px; páginas com padding 32px, cards 20px, gaps de 10–16px entre cards.
- **Raios:** 10px em controles, 14px em cards (ecoa o arredondamento da nuvem), 20px em diálogos, pill em badges.
- **Cards:** fundo branco, borda 1px `--border-default`, sombra `xs`. Hover (se clicável): borda mais forte + sombra `md`. Selecionado: borda terracota + halo de 3px.
- **Sombras:** baixas e quentes (base `rgba(42,29,26,…)`); só `lg` em modais e toasts.
- **Fundos:** planos, sem gradientes, sem texturas, sem imagens full-bleed. Painel escuro `#221715` para áreas de marca (login) e para código.
- **Motivo gráfico:** faixas horizontais da nuvem (camadas). Pode ser usado como listras finas em ilustrações, nunca redesenhando a nuvem.
- **Hover:** escurece um passo (primary 500→600) ou fundo `sand-100` em ghost. **Press:** translada 1px para baixo. **Foco:** anel terracota 3px a 28%.
- **Animação:** discreta; 120–280ms, `cubic-bezier(.2,.7,.2,1)`. Sem bounce. Transições de cor, sombra e posição do switch.
- **Transparência/blur:** apenas o overlay do diálogo (`rgba(34,23,21,.45)`), sem blur.
- **Layout:** barra lateral fixa de 248px, cabeçalho de 64px, conteúdo até 1200px.

## Iconography
- **Lucide** via CDN (`lucide-static` icon font, carregado em `tokens/fonts.css`); uso: `<i class="icon-cloud"></i>`. Componentes recebem o nome do ícone como string (`iconLeft="download"`).
- Traço 2px, cantos arredondados, combinam com Sora e com a nuvem. Tamanhos 14/16/18px na interface.
- Ícones de serviço (server, database, hard-drive, network) aparecem em terracota; os demais herdam a cor do texto.
- Sem emoji e sem caracteres Unicode como ícone.
- A marca (nuvem fatiada) não é ícone de interface: use apenas como logo.

## Substituições a confirmar
- Fontes carregadas do Google Fonts (Sora, IBM Plex Sans, IBM Plex Mono); não há arquivos locais.
- `logo-horizontal*.svg` usa texto SVG em Sora; para uso fora do navegador, converter o texto em contornos.
