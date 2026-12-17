import '../platform/config/load-env';
import mongoose from 'mongoose';
import { TransactionModel, transactionIdempotencyIndex } from '../modules/payment/transaction.model';

async function migrate(): Promise<void> {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    throw new Error('Set MONGO_URI or MONGO_URI_FILE to the NikPal database before running this migration.');
  }

  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });

  try {
    const transactions = TransactionModel.collection;
    // Keep uniqueness enforced while MongoDB builds the replacement index.
    await transactions.createIndex(transactionIdempotencyIndex.keys, transactionIdempotencyIndex.options);

    try {
      await transactions.dropIndex('merchantId_1_idempotencyKey_1');
    } catch (error) {
      // The old index can already be absent on a fresh database or after a previous run.
      if (!(error instanceof mongoose.mongo.MongoServerError) || error.code !== 27) {
        throw error;
      }
    }
  } finally {
    await mongoose.disconnect();
  }
}

migrate()
  .then(() => console.log('Transaction idempotency index migration completed.'))
  .catch((error: unknown) => {
    console.error('Transaction idempotency index migration failed.', error);
    process.exitCode = 1;
  });
