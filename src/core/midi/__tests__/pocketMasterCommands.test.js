import {
  getChainOrderFrame,
  getEffectTypeFrame,
  getModuleStateFrame,
  getParameterFrame,
  getPresetSelectFrame,
} from '../pocketMasterCommands';

describe('Pocket Master command catalogue', () => {
  test('resolves real module and algorithm command frames', () => {
    expect(getModuleStateFrame(3, true)).toBe('8080F0020900010000000A0101040900030000000000000001000000000000F7');
    expect(getEffectTypeFrame(3, 308)).toContain('03050000000007F7');
  });

  test('resolves parameter values from the source command table', () => {
    const command = getParameterFrame(0, 0, 50);
    expect(command.value).toBe(50);
    expect(command.frame.startsWith('8080F0')).toBe(true);
  });

  test('resolves supported chain and preset commands', () => {
    expect(getChainOrderFrame([0, 1, 6, 7, 8, 2, 3, 4, 5])).toContain('010104040000000100060007000800020003000400050009F7');
    expect(getPresetSelectFrame('P01', 'user')).toContain('010104030000000000000000F7');
  });

  test('rejects duplicate or incomplete module orders', () => {
    expect(() => getChainOrderFrame([0, 1, 2])).toThrow('nine modules');
  });
});
