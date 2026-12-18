import { test } from 'node:test'
import assert from 'node:assert/strict'
import { camposReativacao, estaEncerrado } from '@/lib/crm/reativacao'

test('encerramento sobrescreveu o término: volta a null e limpa o motivo', () => {
  assert.deepEqual(camposReativacao({ data_termino: '2026-12-17', data_encerramento: '2026-12-17' }), {
    status: 'ativo', motivo_encerramento: null, data_encerramento: null, caucao_devolvida: null, data_termino: null,
  })
})

test('término que não foi sobrescrito é mantido', () => {
  assert.equal(camposReativacao({ data_termino: '2028-10-29', data_encerramento: '2026-12-17' }).data_termino, '2028-10-29')
})

test('pela edição: término intocado é descartado, término novo vale', () => {
  const c = { data_termino: '2026-12-17', data_encerramento: '2026-12-17' }
  assert.equal(camposReativacao(c, 'ativo', '2026-12-17').data_termino, null)
  assert.equal(camposReativacao(c, 'inadimplente', '2029-06-20').data_termino, '2029-06-20')
  assert.equal(camposReativacao(c, 'inadimplente').status, 'inadimplente')
})

test('só encerrado e rescindido contam como encerrados', () => {
  assert.deepEqual(['encerrado', 'rescindido', 'ativo', 'inadimplente', null].map(estaEncerrado), [true, true, false, false, false])
})
