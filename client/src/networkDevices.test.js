import {
  buildBuildingDevices,
  employeeKey,
  parseDeviceKey,
  pointDeviceLabel,
} from './networkDevices';

describe('buildBuildingDevices', () => {
  const equipment = [
    { id: 4, building: ' הנדסה ', office: '250', category: 'computer', manufacturer: 'Lenovo', model: 'E14', name: 'ניר', email: 'nir@x.com' },
    { id: 5, building: 'הנדסה', office: '', category: 'phone', manufacturer: 'Apple', model: '15', name: 'דנה' },
    { id: 6, building: 'מחשוב', office: '230', category: 'computer', manufacturer: 'Dell', model: 'X', name: 'יוסי' },
  ];
  const accessories = [
    { id: 1, building: 'הנדסה', office: '250', type: 'printer', manufacturer: 'HP', model: 'M404' },
    { id: 2, building: 'הנדסה', office: '210', type: 'monitor', manufacturer: 'Dell', size: '27' },
    { id: 3, building: 'מחשוב', office: '230', type: 'dockingStation', manufacturer: 'Lenovo' },
  ];

  it('returns only devices in the building that have an office', () => {
    const devices = buildBuildingDevices(equipment, accessories, 'הנדסה');
    expect(devices.map((device) => device.key).sort()).toEqual([
      'accessory:1',
      'accessory:2',
      'equipment:4',
    ]);
  });

  it('labels devices and records the equipment owner', () => {
    const devices = buildBuildingDevices(equipment, accessories, 'הנדסה');
    const byKey = Object.fromEntries(devices.map((device) => [device.key, device]));

    expect(byKey['equipment:4']).toMatchObject({
      kind: 'equipment',
      office: '250',
      label: 'מחשב Lenovo E14',
      ownerName: 'ניר',
      ownerKey: employeeKey('ניר', 'nir@x.com'),
    });
    expect(byKey['accessory:1']).toMatchObject({ kind: 'accessory', label: 'מדפסת HP M404', ownerKey: '' });
    expect(byKey['accessory:2'].label).toBe('מסך Dell 27"');
  });

  it('returns nothing without a building', () => {
    expect(buildBuildingDevices(equipment, accessories, '')).toEqual([]);
  });
});

describe('parseDeviceKey', () => {
  it.each([
    ['equipment:4', { equipmentId: '4', accessoryId: '' }],
    ['accessory:2', { equipmentId: '', accessoryId: '2' }],
    ['', { equipmentId: '', accessoryId: '' }],
  ])('parses %p', (key, expected) => {
    expect(parseDeviceKey(key)).toEqual(expected);
  });
});

describe('pointDeviceLabel', () => {
  it('describes linked equipment, accessories, or nothing', () => {
    expect(
      pointDeviceLabel({ equipment_id: 4, equipment_category: 'phone', equipment_manufacturer: 'Apple', equipment_model: '15' })
    ).toBe('פלאפון Apple 15');
    expect(pointDeviceLabel({ accessory_id: 1, accessory_type: 'dockingStation', accessory_manufacturer: 'Lenovo' })).toBe(
      'תחנת עגינה Lenovo'
    );
    expect(pointDeviceLabel({})).toBe('');
  });
});
