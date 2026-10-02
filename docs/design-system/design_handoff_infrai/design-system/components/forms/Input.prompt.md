Campo de texto do formulário guiado; use `multiline` para "Descreva seu produto" e `mono` para repositório/branch.

```jsx
<Input label="Nome do projeto" placeholder="ex.: loja-online" />
<Input label="Descreva seu produto" multiline rows={5} hint="Quanto mais detalhes, melhor a recomendação." />
<Input label="Branch" icon="git-branch" mono defaultValue="main" error="Branch não encontrada" />
```
