Modal com título, descrição e rodapé de ações; use para confirmar ações como abrir pull request.

```jsx
<Dialog title="Abrir pull request?" description="Criaremos a branch infrai/terraform com a pasta infra/." onClose={close}
  footer={<><Button variant="ghost" onClick={close}>Cancelar</Button><Button>Abrir pull request</Button></>} />
```
