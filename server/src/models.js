import { DataTypes } from 'sequelize';
import sequelize from './db.js';

// User Schema Model
export const User = sequelize.define('User', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true
  },
  username: {
    type: DataTypes.STRING,
    allowNull: false
  },
  email: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
    validate: {
      isEmail: true
    }
  },
  password: {
    type: DataTypes.STRING,
    allowNull: false
  },
  role: {
    type: DataTypes.STRING,
    defaultValue: 'user' // 'user' or 'admin'
  },
  emergencyContacts: {
    type: DataTypes.TEXT,
    allowNull: true
  }
});

// Device Schema Model
export const Device = sequelize.define('Device', {
  id: {
    type: DataTypes.STRING,
    primaryKey: true,
    allowNull: false
  },
  userEmail: {
    type: DataTypes.STRING,
    allowNull: true
  },
  status: {
    type: DataTypes.STRING,
    defaultValue: 'Offline'
  },
  ppm: {
    type: DataTypes.STRING,
    defaultValue: '0'
  },
  lastActive: {
    type: DataTypes.STRING,
    defaultValue: 'Belum Aktif'
  }
});

// Persistent Telemetry History Log Model
export const TelemetryLog = sequelize.define('TelemetryLog', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true
  },
  deviceId: {
    type: DataTypes.STRING,
    allowNull: false
  },
  ppm: {
    type: DataTypes.INTEGER,
    allowNull: false
  },
  mq135Ppm: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  mq4Ppm: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  status: {
    type: DataTypes.STRING,
    defaultValue: 'Online'
  },
  recordedAt: {
    type: DataTypes.BIGINT,
    allowNull: false
  }
}, {
  indexes: [
    { fields: ['deviceId', 'recordedAt'] }
  ]
});

// Pending / Processed Device Order Model
export const DeviceOrder = sequelize.define('DeviceOrder', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true
  },
  userEmail: {
    type: DataTypes.STRING,
    allowNull: false
  },
  requestedName: {
    type: DataTypes.STRING,
    allowNull: true
  },
  notes: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  status: {
    type: DataTypes.STRING,
    defaultValue: 'pending' // 'pending', 'approved', 'rejected'
  },
  assignedDeviceId: {
    type: DataTypes.STRING,
    allowNull: true
  }
}, {
  indexes: [
    { fields: ['userEmail', 'status'] }
  ]
});
