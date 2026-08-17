import { MongoClient, type Collection } from 'mongodb';
import type { AuditRecord, AuditStorePort } from '../application/ports';

export class MongoAuditStore implements AuditStorePort {
  private readonly client: MongoClient;
  private collection: Collection<AuditRecord & { _id: string }> | null = null;

  constructor(private readonly url: string, private readonly databaseName: string) {
    this.client = new MongoClient(url, { retryWrites: true });
  }

  async connect(): Promise<void> {
    await this.client.connect();
    const database = this.client.db(this.databaseName);
    const collection = database.collection<AuditRecord & { _id: string }>('audit_events');
    await collection.createIndex({ orderId: 1, occurredAt: -1 });
    this.collection = collection;
  }

  async record(record: AuditRecord): Promise<void> {
    if (!this.collection) {
      throw new Error('MongoDB audit store is not connected');
    }
    await this.collection.updateOne(
      { _id: record.eventId },
      { $set: record, $setOnInsert: { _id: record.eventId } },
      { upsert: true },
    );
  }

  async list(orderId: string | undefined, limit: number): Promise<AuditRecord[]> {
    if (!this.collection) {
      throw new Error('MongoDB audit store is not connected');
    }
    const filter = orderId ? { orderId } : {};
    const records = await this.collection.find(filter).sort({ occurredAt: -1 }).limit(limit).toArray();
    return records.map(({ _id: _eventId, ...record }) => record);
  }

  async health(): Promise<boolean> {
    try {
      await this.client.db(this.databaseName).command({ ping: 1 });
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.client.close();
    this.collection = null;
  }
}
