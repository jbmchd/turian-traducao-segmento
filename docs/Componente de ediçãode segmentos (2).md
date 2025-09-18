Especificação da Tarefa – Componente
de Edição de Segmentos
Objetivo
Criar um componente React + hook que permita editar segmentos de tradução
(semelhante ao que a Smartcat faz).
O sistema deve lidar com texto normal e tags de marcação (<g>, <mrk>, etc.),
garantindo regras de consistência.
Estrutura de Dados (exemplo real do backend)
O backend retorna dados como no JSON response.json.
O foco para essa tarefa são os segmentos:
Regras de Implementação
1. Contexto e Funções Mock
• O componente deve consumir dados do contexto.
• Criar mocks de funções do contexto:
o startEditing(segmentId) → muda status para "in progress".
o saveSegment(segmentId, payload) → salva alterações (texto com
tags, texto limpo, validações).
2. Edição de Texto
• Ao clicar no campo de edição:
o Chamar startEditing(segmentId).
• Ao salvar (Alt+Enter):
o Chamar saveSegment com:
{
 textWithTags: "<mrk ...><g id='1'>Tradução do texto.</g></mrk>",
 textWithoutTags: "Tradução do texto.",
 tags: [...]
}
• Se usuário sair sem salvar → borda vermelha indicando "alterações não
salvas".
3. Edição de Tags
Tags devem ser exibidas visualmente como placeholders (ex: ⟨1⟩).
• Regras:
o Usuário pode inserir e remover tags.
o Não pode haver mais tags no target que no source.
o Se faltar tags → erro ao salvar.
o Se houver tag aberta e não fechada → feedback visual (ex: vermelho) e
bloqueio de salvamento.
4. Usabilidade
• Undo/Redo no campo de edição.
Critérios de Aceite
1. Usuário consegue editar o target.
2. Salvar com Alt+Enter chama função mock correta.
3. Tags são exibidas e respeitam validações.
4. Feedback visual para:
a. alterações não salvas,
b. tags incorretas,
c. erros de consistência.
5. Undo/Redo funciona.