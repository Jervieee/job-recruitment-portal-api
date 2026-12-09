const fs = require('node:fs/promises');
const path = require('node:path');
const { MongoMemoryServer } = require('mongodb-memory-server');

const port = Number(process.env.MONGODB_LOCAL_PORT) || 53799;
const dbPath = path.resolve(__dirname, '../data/local-mongodb');
let mongo;
let stopping = false;

const stop = async (signal) => {
  if (stopping) return;
  stopping = true;
  if (signal) console.log(`${signal} received; stopping local MongoDB...`);
  if (mongo) await mongo.stop();
  process.exit(0);
};

process.on('SIGINT', () => void stop('SIGINT'));
process.on('SIGTERM', () => void stop('SIGTERM'));

fs.mkdir(dbPath, { recursive: true })
  .then(() => MongoMemoryServer.create({
    instance: {
      dbPath,
      port,
      storageEngine: 'wiredTiger',
    },
  }))
  .then((instance) => {
    mongo = instance;
    console.log(`Local MongoDB running at ${mongo.getUri('job_recruitment_portal')}`);
    console.log(`Database files are stored in ${dbPath}`);
  })
  .catch((error) => {
    console.error('Could not start local MongoDB:', error.message);
    process.exit(1);
  });
