import { equipmentStatusLabels, normalizeEquipmentStatus } from '../constants';

function StatusBadge({ status }) {
  const normalizedStatus = normalizeEquipmentStatus(status);

  return (
    <span className={`status-badge status-badge-${normalizedStatus}`}>
      {equipmentStatusLabels[normalizedStatus]}
    </span>
  );
}

export default StatusBadge;
