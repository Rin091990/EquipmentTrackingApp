import { accessoryTypeLabels } from './constants';

const equipmentCategoryLabels = {
  computer: 'מחשב',
  phone: 'פלאפון',
};

const clean = (value) => String(value ?? '').trim();

// Stable key for an employee (name + email) used by the wall point employee dropdown.
export const employeeKey = (name, email) => JSON.stringify([name || '', email || '']);

export const equipmentDeviceKey = (id) => `equipment:${id}`;
export const accessoryDeviceKey = (id) => `accessory:${id}`;

export const parseDeviceKey = (key) => {
  const [kind, id] = String(key || '').split(':');
  return {
    equipmentId: kind === 'equipment' ? id : '',
    accessoryId: kind === 'accessory' ? id : '',
  };
};

const joinParts = (parts) => parts.map(clean).filter(Boolean).join(' ');

export const equipmentLabel = ({ category, manufacturer, model }) =>
  joinParts([equipmentCategoryLabels[category] || category, manufacturer, model]) || 'ציוד';

export const accessoryLabel = ({ type, manufacturer, model, size }) =>
  joinParts([
    accessoryTypeLabels[type] || type,
    manufacturer,
    model || (size ? `${size}"` : ''),
  ]) || 'ציוד נלווה';

// Label for the device linked to a wall point row returned by the API.
export const pointDeviceLabel = (point) => {
  if (point.equipment_id) {
    return equipmentLabel({
      category: point.equipment_category,
      manufacturer: point.equipment_manufacturer,
      model: point.equipment_model,
    });
  }
  if (point.accessory_id) {
    return accessoryLabel({
      type: point.accessory_type,
      manufacturer: point.accessory_manufacturer,
      model: point.accessory_model,
      size: point.accessory_size,
    });
  }
  return '';
};

// All devices (equipment records and office accessories) in a building that can sit on a point.
export const buildBuildingDevices = (equipmentRows, accessories, building) => {
  if (!building) return [];

  const equipment = equipmentRows
    .filter((row) => clean(row.building) === building && clean(row.office))
    .map((row) => {
      const name = clean(row.name);
      return {
        key: equipmentDeviceKey(row.id),
        kind: 'equipment',
        office: clean(row.office),
        label: equipmentLabel(row),
        ownerName: name,
        ownerKey: name ? employeeKey(name, clean(row.email)) : '',
      };
    });

  const officeAccessories = accessories
    .filter((item) => clean(item.building) === building && clean(item.office))
    .map((item) => ({
      key: accessoryDeviceKey(item.id),
      kind: 'accessory',
      office: clean(item.office),
      label: accessoryLabel(item),
      ownerName: '',
      ownerKey: '',
    }));

  return [...equipment, ...officeAccessories].sort((a, b) => a.label.localeCompare(b.label, 'he'));
};
