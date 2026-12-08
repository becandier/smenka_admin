// Составной id строки реестра экземпляров чек-листов ("{shift_id}:{instance_id}"). У бэка нет
// одиночного GET по реестру: деталь открывается через GET /shifts/{shift_id}/checklists/
// {instance_id}, поэтому shift_id несём в id через весь Show-роут. Кодирует getList
// dataProvider и ссылки из уведомлений, разбирает getOne.
export const checklistInstanceRecordId = (shiftId: string, instanceId: string): string =>
  `${shiftId}:${instanceId}`;

export const parseChecklistInstanceRecordId = (
  id: string,
): { shiftId: string; instanceId: string } | null => {
  const [shiftId, instanceId] = id.split(':');
  return shiftId && instanceId ? { shiftId, instanceId } : null;
};
