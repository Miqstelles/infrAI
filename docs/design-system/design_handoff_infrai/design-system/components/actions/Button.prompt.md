Botão padrão do infrAI; use primary para a ação principal da tela (ex.: "Gerar recomendação") e secondary/ghost para as demais.

```jsx
<Button iconRight="arrow-right">Gerar recomendação</Button>
<Button variant="secondary" iconLeft="download">Baixar Terraform</Button>
<Button variant="ghost" size="sm">Cancelar</Button>
```

- Variantes: primary (terracota), secondary (branco com borda), ghost, dark, danger.
- Tamanhos sm 32px, md 40px, lg 48px. `loading` troca o ícone por spinner e bloqueia clique.
- Rótulos em verbo no infinitivo, sentence case.
