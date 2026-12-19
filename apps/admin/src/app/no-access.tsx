export function NoAccess() {
  return (
    <div className="card">
      <h1>Нет доступа</h1>
      <p className="muted">У этой учётной записи нет роли сотрудника. Роль может выдать только владелец (owner); выдать её себе нельзя.</p>
    </div>
  );
}
