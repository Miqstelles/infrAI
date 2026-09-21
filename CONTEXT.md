# Domínio infrAI

O infrAI apoia a decisão de infraestrutura para produtos de software ainda não provisionados. No MVP, seu domínio termina na recomendação e na estimativa: ele não cria nem monitora recursos nos provedores de nuvem. Uma fase futura poderá adicionar Implantação Assistida sem alterar o significado de Recomendação.

## Linguagem

**Usuário**:
Pessoa autenticada que cadastra projetos e solicita recomendações.
_Evitar_: Cliente, conta

**Projeto**:
Produto de software que o Usuário pretende hospedar e para o qual deseja avaliar infraestrutura.
_Evitar_: Aplicação, sistema do cliente

**Perfil de Demanda**:
Registro imutável das características, restrições e expectativas de carga submetidas para análise em um momento específico.
_Evitar_: Formulário, questionário, requisitos do projeto

**Recomendação**:
Resultado versionado da análise de um Perfil de Demanda, contendo justificativas, premissas e uma ou mais Alternativas de Arquitetura.
_Evitar_: Resposta da IA, solução

**Alternativa de Arquitetura**:
Composição comparável de recursos que atende ao Perfil de Demanda segundo um provedor ou estratégia de hospedagem.
_Evitar_: Plano, orçamento

**Item de Infraestrutura**:
Participação configurada de um Serviço de Nuvem em uma Alternativa de Arquitetura, incluindo quantidade e parâmetros de dimensionamento.
_Evitar_: Produto, componente genérico

**Provedor de Nuvem**:
Organização ou plataforma que oferece os Serviços de Nuvem registrados no catálogo.
_Evitar_: Vendor, cloud

**Serviço de Nuvem**:
Oferta catalogada de computação, dados, armazenamento, rede, observabilidade ou hospedagem que pode compor uma alternativa.
_Evitar_: Recurso, produto de nuvem

**Preço de Referência**:
Valor datado, regionalizado e associado a uma unidade de cobrança de um Serviço de Nuvem.
_Evitar_: Preço atual, preço em tempo real

**Estimativa de Custo**:
Total mensal calculado deterministicamente a partir dos itens dimensionados e dos Preços de Referência aplicáveis.
_Evitar_: Fatura, preço garantido, custo da IA

**Premissa**:
Condição considerada verdadeira durante a geração da Recomendação e que limita a validade do resultado.
_Evitar_: Fato, requisito

**Catálogo de Nuvem**:
Conjunto curado de Provedores, Serviços de Nuvem e Preços de Referência utilizado para contextualizar a análise e calcular custos.
_Evitar_: Base da IA, tabela de preços

**Relatório de Recomendação**:
Representação exportável de uma Recomendação já persistida, sem criar uma nova análise.
_Evitar_: Recomendação em PDF

**Implantação Assistida**:
Capacidade futura e separada da Recomendação na qual o Usuário revisa e autoriza mudanças antes que a infraestrutura seja criada ou alterada em sua conta de nuvem.
_Evitar_: Recomendação automática, deploy automático
