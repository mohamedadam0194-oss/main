/** Import columns. `key` is also the template header. Required fields must be mapped and non-empty in every row. */
export const TARGET_FIELDS = [
  { key: 'external_source', label: 'External source', required: false, synonyms: ['externalsource', 'source', 'system', 'channel'] },
  { key: 'external_reference', label: 'External reference', required: false, synonyms: ['externalreference', 'reference', 'ref', 'externalid', 'erpreference', 'ponumber'] },
  { key: 'customer_name', label: 'Customer name', required: true, synonyms: ['customer', 'customername', 'client', 'clientname', 'name'] },
  { key: 'customer_phone', label: 'Customer phone', required: true, synonyms: ['phone', 'customerphone', 'mobile', 'telephone', 'tel', 'phonenumber', 'customermobile'] },
  { key: 'sales_representative', label: 'Sales representative', required: true, synonyms: ['salesrep', 'salesrepresentative', 'representative', 'rep', 'salesperson', 'repcode'] },
  { key: 'order_received_at', label: 'Received date', required: true, synonyms: ['receiveddate', 'orderdate', 'received', 'date', 'receivedat', 'orderreceivedat'] },
  { key: 'expected_collection_at', label: 'Expected collection date', required: false, synonyms: ['expectedcollection', 'collectiondate', 'expectedcollectiondate', 'duedate', 'expecteddate'] },
  { key: 'order_description', label: 'Order details', required: true, synonyms: ['description', 'details', 'orderdetails', 'items', 'orderdescription'] },
  { key: 'order_amount', label: 'Amount', required: false, synonyms: ['amount', 'orderamount', 'total', 'value', 'price'] },
  { key: 'order_type', label: 'Order type', required: false, synonyms: ['type', 'ordertype', 'category'] },
  { key: 'notes', label: 'Notes', required: false, synonyms: ['note', 'comments', 'remarks'] },
  { key: 'additional_info', label: 'Additional information', required: false, synonyms: ['additionalinformation', 'extra', 'extrainfo', 'additional'] },
] as const;
export type FieldKey = (typeof TARGET_FIELDS)[number]['key'];
export const FIELD_KEYS = TARGET_FIELDS.map((f) => f.key) as FieldKey[];
export const REQUIRED_KEYS = TARGET_FIELDS.filter((f) => f.required).map((f) => f.key) as FieldKey[];
export const fieldLabel = (k: string) => TARGET_FIELDS.find((f) => f.key === k)?.label ?? k;

export const LIMITS = { maxBytes: 2 * 1024 * 1024, maxRows: 2000, maxColumns: 40, maxCellChars: 5000 } as const;
