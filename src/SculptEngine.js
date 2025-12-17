import * as THREE from 'three';

export class SculptEngine {
    constructor() {
        this.mesh = null;
        
        // History Management
        this.history = [];
        this.historyIndex = -1;
        this.maxHistory = 20;

        // Temps
        this._v1 = new THREE.Vector3();
        this._pos = new THREE.Vector3();
        this._normal = new THREE.Vector3();
        this._localHit = new THREE.Vector3();
        this._avgPos = new THREE.Vector3();
        this._avgNormal = new THREE.Vector3();
    }

    setMesh(mesh) {
        this.mesh = mesh;
        if (!mesh.geometry.attributes.normal) {
            mesh.geometry.computeVertexNormals();
        }
        if (mesh.geometry.attributes.position.setUsage) {
            mesh.geometry.attributes.position.setUsage(THREE.DynamicDrawUsage);
        }
        mesh.geometry.computeBoundingSphere();
        
        // Initialize History with base state
        this.history = [];
        this.historyIndex = -1;
        this.recordState(); // Initial state
    }
    
    // --- History System ---

    startStroke() {
        // Called when input starts. If we are in the middle of history, trim future.
        if (this.historyIndex < this.history.length - 1) {
            this.history = this.history.slice(0, this.historyIndex + 1);
        }
    }

    endStroke() {
        // Called when input ends. Record new state.
        this.recordState();
    }

    recordState() {
        if (!this.mesh) return;
        const positions = this.mesh.geometry.attributes.position.array;
        const copy = new Float32Array(positions);
        
        this.history.push(copy);
        this.historyIndex++;
        
        if (this.history.length > this.maxHistory) {
            this.history.shift();
            this.historyIndex--;
        }
    }

    undo() {
        if (this.historyIndex > 0) {
            this.historyIndex--;
            this.applyState(this.history[this.historyIndex]);
        }
    }

    redo() {
        if (this.historyIndex < this.history.length - 1) {
            this.historyIndex++;
            this.applyState(this.history[this.historyIndex]);
        }
    }

    applyState(positions) {
        if (!this.mesh) return;
        const attr = this.mesh.geometry.attributes.position;
        attr.array.set(positions);
        attr.needsUpdate = true;
        this.mesh.geometry.computeVertexNormals();
    }

    // --- Sculpting ---

    sculpt(hitPoint, hitNormal, params) {
        if (!this.mesh) return;

        const geometry = this.mesh.geometry;
        const positions = geometry.attributes.position;
        const normals = geometry.attributes.normal;
        
        // Transform hit to local space
        const invMatrix = this.mesh.matrixWorld.clone().invert();
        this._localHit.copy(hitPoint).applyMatrix4(invMatrix);
        
        // Approx scale for radius
        const avgScale = (this.mesh.scale.x + this.mesh.scale.y + this.mesh.scale.z) / 3;
        const localRadius = params.radius / avgScale;
        const localRadiusSq = localRadius * localRadius;

        const count = positions.count;
        const p = this._pos;
        let modified = false;

        // Pass 1: Gather affected vertices and calculate area averages
        // This is done for ALL tools now to enable safer "Area Normal" sculpting
        let affectedIndices = [];
        this._avgPos.set(0,0,0);
        this._avgNormal.set(0,0,0);

        for (let i = 0; i < count; i++) {
            p.fromBufferAttribute(positions, i);
            if (p.distanceToSquared(this._localHit) < localRadiusSq) {
                affectedIndices.push(i);
                this._avgPos.add(p);
                this._v1.fromBufferAttribute(normals, i);
                this._avgNormal.add(this._v1);
            }
        }

        if (affectedIndices.length === 0) return;

        // Finalize averages
        this._avgPos.divideScalar(affectedIndices.length);
        this._avgNormal.normalize();

        // Pass 2: Apply Deformation
        for (let k = 0; k < affectedIndices.length; k++) {
            const i = affectedIndices[k];
            
            p.fromBufferAttribute(positions, i);
            // Re-calc distance (optimized: we could cache this, but it's cheap)
            const dist = p.distanceTo(this._localHit);
            
            let falloff = Math.max(0, 1 - dist / localRadius);
            falloff = falloff * falloff * (3 - 2 * falloff); // Smoother Hermite blend

            const force = params.intensity * falloff * 0.02;

            if (params.tool === 'pull') {
                // Use Area Normal (avgNormal) instead of Vertex Normal
                // This prevents vertices from splaying out and creating holes/tearing
                p.addScaledVector(this._avgNormal, force);
                modified = true;
            } 
            else if (params.tool === 'push') {
                // Same for push - moves the whole patch uniformly
                p.addScaledVector(this._avgNormal, -force);
                modified = true;
            } 
            else if (params.tool === 'smooth') {
                // Move towards the average position of the brush area
                p.lerp(this._avgPos, force * 0.5);
                modified = true;
            } 
            else if (params.tool === 'flatten') {
                // Project onto the plane defined by _avgPos and _avgNormal
                this._v1.subVectors(p, this._avgPos);
                const d = this._v1.dot(this._avgNormal);
                p.addScaledVector(this._avgNormal, -d * force * 2.0); 
                modified = true;
            }
            else if (params.tool === 'pinch') {
                // Pulls vertices towards the center of the brush
                p.lerp(this._localHit, force);
                modified = true;
            }
            else if (params.tool === 'crease') {
                // Combines a push (carving in) with a pinch (tightening)
                p.addScaledVector(this._avgNormal, -force);
                p.lerp(this._localHit, force * 0.5);
                modified = true;
            }

            positions.setXYZ(i, p.x, p.y, p.z);
        }

        if (modified) {
            positions.needsUpdate = true;
            this.mesh.geometry.computeVertexNormals();
        }
    }
}

