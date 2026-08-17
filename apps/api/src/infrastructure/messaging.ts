import amqp from 'amqplib';
import type { Channel, ChannelModel, ConsumeMessage } from 'amqplib';
import type { EventBusPort, EventEnvelope } from '../application/ports';

const EVENTS_EXCHANGE = 'commerce.events';
const DEAD_LETTER_EXCHANGE = 'commerce.dead-letter';

export class RabbitMqBus implements EventBusPort {
  private connection: ChannelModel | null = null;
  private channel: Channel | null = null;

  constructor(private readonly url: string) {}

  async connect(): Promise<void> {
    const connection = await amqp.connect(this.url);
    this.connection = connection;
    connection.on('error', (error) => {
      console.error('rabbitmq_connection_error', error);
    });
    const channel = await connection.createChannel();
    this.channel = channel;
    await channel.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
    await channel.assertExchange(DEAD_LETTER_EXCHANGE, 'direct', { durable: true });
  }

  async publish(event: EventEnvelope): Promise<void> {
    if (!this.channel) {
      throw new Error('RabbitMQ bus is not connected');
    }
    const published = this.channel.publish(
      EVENTS_EXCHANGE,
      event.type,
      Buffer.from(JSON.stringify(event)),
      { persistent: true, contentType: 'application/json', messageId: event.id },
    );
    if (!published) {
      await new Promise<void>((resolve) => this.channel?.once('drain', resolve));
    }
  }

  async subscribe(queue: string, pattern: string, handler: (event: EventEnvelope) => Promise<void>): Promise<void> {
    if (!this.channel) {
      throw new Error('RabbitMQ bus is not connected');
    }
    const deadQueue = `${queue}.dead`;
    await this.channel.assertQueue(deadQueue, { durable: true });
    await this.channel.bindQueue(deadQueue, DEAD_LETTER_EXCHANGE, queue);
    await this.channel.assertQueue(queue, {
      durable: true,
      arguments: { 'x-dead-letter-exchange': DEAD_LETTER_EXCHANGE, 'x-dead-letter-routing-key': queue },
    });
    await this.channel.bindQueue(queue, EVENTS_EXCHANGE, pattern);
    await this.channel.consume(queue, async (message: ConsumeMessage | null) => {
      if (!message || !this.channel) {
        return;
      }
      try {
        const event = JSON.parse(message.content.toString()) as EventEnvelope;
        await handler(event);
        this.channel.ack(message);
      } catch (error) {
        console.error('rabbitmq_consumer_error', error);
        this.channel.nack(message, false, false);
      }
    });
  }

  async health(): Promise<boolean> {
    return this.connection !== null && this.channel !== null;
  }

  async close(): Promise<void> {
    await this.channel?.close();
    await this.connection?.close();
    this.channel = null;
    this.connection = null;
  }
}
