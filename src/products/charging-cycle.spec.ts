import { BadRequestException } from '@nestjs/common';
import { assertValidChargingCycle } from './charging-cycle';

describe('assertValidChargingCycle (#46)', () => {
  it.each([undefined, null, {}, { RAM: '8 GB' }, { 'Charging Cycle': '' }, { 'Charging Cycle': null }])(
    'allows %p (optional)',
    (specs) => expect(() => assertValidChargingCycle(specs)).not.toThrow(),
  );

  it.each(['0', '245', 245, ' 12 '])('allows whole number %p', (v) => {
    expect(() => assertValidChargingCycle({ 'Charging Cycle': v })).not.toThrow();
  });

  it.each(['-1', -1, '2.5', 2.5, 'abc', '1e3', '12 cycles'])('rejects %p', (v) => {
    expect(() => assertValidChargingCycle({ 'Charging Cycle': v })).toThrow(BadRequestException);
  });

  it('matches the key in any spelling', () => {
    expect(() => assertValidChargingCycle({ charging_cycle: '-2' })).toThrow(BadRequestException);
    expect(() => assertValidChargingCycle({ chargingCycle: 'x' })).toThrow(BadRequestException);
  });
});
