import { describe, expect, it } from 'vitest';
import { checklistInstanceRecordId, parseChecklistInstanceRecordId } from './checklistInstanceId';

describe('составной id экземпляра чек-листа', () => {
  it('кодирует и разбирает обратно', () => {
    const id = checklistInstanceRecordId('shift-1', 'inst-1');
    expect(parseChecklistInstanceRecordId(id)).toEqual({
      shiftId: 'shift-1',
      instanceId: 'inst-1',
    });
  });

  it('неполный id — null', () => {
    expect(parseChecklistInstanceRecordId('shift-1')).toBeNull();
    expect(parseChecklistInstanceRecordId(':inst')).toBeNull();
  });
});
