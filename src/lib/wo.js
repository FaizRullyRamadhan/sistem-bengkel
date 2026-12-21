export const WO_SELECT = `*, vehicle:vehicles(id, plate_number, brand, model, color, year),
  customer:customers!work_orders_customer_id_fkey(id, name, phone),
  insurer:customers!work_orders_insurer_id_fkey(id, name)`

// Kendaraan yang lebih dari sekian hari belum SPK diberi tanda peringatan.
export const SPK_WARN_DAYS = 3

// Kolom tambahan papan antrian: work order yang SPK-nya / datanya sudah dicatat tapi unitnya belum masuk bengkel.
export const AWAITING_COL = 'menunggu_unit'
export const AWAITING_LABEL = 'Menunggu Unit'
