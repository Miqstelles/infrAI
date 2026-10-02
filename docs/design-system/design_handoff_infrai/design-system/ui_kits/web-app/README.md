# UI kit — infrAI Web app

Protótipo navegável da aplicação web descrita no planejamento do projeto. Não existe produto implementado ainda; as telas foram criadas a partir do escopo do documento (formulário guiado, recomendação, comparação de provedores, Terraform, histórico, GitHub App).

Telas:
- `LoginScreen.jsx` — login com GitHub ou e-mail.
- `AppShell.jsx` — barra lateral + cabeçalho.
- `NewRecommendation.jsx` — formulário guiado em 4 etapas (ideia ou repositório).
- `RecommendationResult.jsx` — arquitetura, comparação de provedores, prévia Terraform, diálogo de pull request e toast.
- `HistoryScreen.jsx` — histórico de recomendações.

Fluxo: Login → Nova recomendação → Gerar → Resultado → Recomendações.
