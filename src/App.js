import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';

import { SculptEngine } from './SculptEngine.js';
import { InputManager } from './InputManager.js';

export class App {
    constructor() {
        this.container = document.getElementById('container');
        
        // Scene Setup
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x222222);
        this.scene.fog = new THREE.Fog(0x222222, 2, 10);

        // Camera
        this.camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 100);
        this.camera.position.set(0, 1.3, 1.2); 
        this.camera.lookAt(0, 0.8, 0);
        
        // Renderer
        try {
            // Robust renderer initialization for restricted environments
            this.renderer = new THREE.WebGLRenderer({ 
                antialias: false, 
                alpha: false,
                powerPreference: 'default', // crucial for avoiding sandbox crashes
                stencil: false,
                depth: true
            });
        } catch (e) {
            console.warn("Standard renderer creation failed, attempting fallback...", e);
            try {
                // Absolute fallback for low-end/restricted devices
                 this.renderer = new THREE.WebGLRenderer({ canvas: document.createElement('canvas') });
            } catch(e2) {
                console.error("Critical: WebGL not supported", e2);
                throw new Error("WebGL is not supported or is disabled in this browser.");
            }
        }
        
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        
        // XR Support
        if (this.renderer.xr) {
            this.renderer.xr.enabled = true;
        }
        
        // Shadows
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.container.appendChild(this.renderer.domElement);
        
        // VR Button
        document.body.appendChild(VRButton.createButton(this.renderer));
        
        // Lighting
        const hemiLight = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
        hemiLight.position.set(0, 20, 0);
        this.scene.add(hemiLight);

        const dirLight = new THREE.DirectionalLight(0xffffff, 2);
        dirLight.position.set(3, 10, 10);
        dirLight.castShadow = true;
        dirLight.shadow.bias = -0.0005; // Reduces shadow artifacts (holes)
        dirLight.shadow.camera.top = 2;
        dirLight.shadow.camera.bottom = -2;
        dirLight.shadow.camera.left = -2;
        dirLight.shadow.camera.right = 2;
        dirLight.shadow.camera.near = 0.1;
        dirLight.shadow.camera.far = 40;
        this.scene.add(dirLight);

        // Environment
        this.initEnvironment();

        // Sculpting System
        this.sculptEngine = new SculptEngine();
        this.inputManager = new InputManager(this.scene, this.renderer, this.camera, this.container);
        
        // State
        this.tools = {
            current: 'pull', // pull, push, smooth, flatten
            radius: 0.15,
            intensity: 0.3, // Lower default intensity for better control
            isSpinning: false,
            wireframe: false
        };

        // Sound
        this.initAudio();

        // Initialize default mesh
        this.createSphere();
        this.isSculpting = false;
        
        // Cursor Visualizer
        this.cursorMesh = new THREE.Mesh(
            new THREE.RingGeometry(1, 1.1, 32),
            new THREE.MeshBasicMaterial({ color: 0xffa500, side: THREE.DoubleSide, transparent: true, opacity: 0.8 })
        );
        this.cursorMesh.rotation.x = -Math.PI / 2;
        this.cursorMesh.visible = false;
        this.scene.add(this.cursorMesh);

        // Event Listeners
        window.addEventListener('resize', this.onWindowResize.bind(this));
        
        // Keyboard Shortcuts
        window.addEventListener('keydown', (e) => {
            if (e.target.tagName === 'INPUT') return; // Ignore if typing in input
            
            switch(e.key.toLowerCase()) {
                case '1': this.setTool('pull'); break;
                case '2': this.setTool('push'); break;
                case '3': this.setTool('smooth'); break;
                case '4': this.setTool('flatten'); break;
                case '5': this.setTool('pinch'); break;
                case '6': this.setTool('crease'); break;
                case 'z': 
                    if (e.ctrlKey || e.metaKey) {
                        if (e.shiftKey) {
                            this.sculptEngine.redo();
                            this.playSquish();
                        } else {
                            this.sculptEngine.undo();
                            this.playSquish();
                        }
                    }
                    break;
                case 'y':
                    if (e.ctrlKey || e.metaKey) {
                        this.sculptEngine.redo();
                        this.playSquish();
                    }
                    break;
            }
        });

        this.setupUI();
        
        // Start Loop
        this.renderer.setAnimationLoop(this.render.bind(this));
    }

    initAudio() {
        this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        this.squishBuffer = null;
        
        fetch('clay_squish.mp3')
            .then(response => response.arrayBuffer())
            .then(arrayBuffer => this.audioCtx.decodeAudioData(arrayBuffer))
            .then(audioBuffer => {
                this.squishBuffer = audioBuffer;
            })
            .catch(e => console.warn("Audio load failed", e));
    }

    playSquish() {
        if (!this.squishBuffer || !this.audioCtx) return;
        if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
        
        const source = this.audioCtx.createBufferSource();
        source.buffer = this.squishBuffer;
        // Randomize pitch slightly
        source.playbackRate.value = 0.8 + Math.random() * 0.4;
        
        const gainNode = this.audioCtx.createGain();
        gainNode.gain.value = 0.2;
        
        source.connect(gainNode);
        gainNode.connect(this.audioCtx.destination);
        source.start(0);
    }

    initEnvironment() {
        // Floor
        const floorGeo = new THREE.PlaneGeometry(10, 10);
        const floorMat = new THREE.MeshStandardMaterial({ 
            color: 0x333333, 
            roughness: 0.8, 
            metalness: 0.2 
        });
        const floor = new THREE.Mesh(floorGeo, floorMat);
        floor.rotation.x = -Math.PI / 2;
        floor.receiveShadow = true;
        this.scene.add(floor);

        // Spinning Platform (Turntable)
        this.turntable = new THREE.Group();
        this.turntable.position.set(0, 1, 0); // Table height
        this.scene.add(this.turntable);

        // Visual Table
        const tableGeo = new THREE.CylinderGeometry(0.6, 0.7, 0.1, 32);
        const tableMat = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.5 });
        const table = new THREE.Mesh(tableGeo, tableMat);
        table.position.y = -0.05; // Just below the target mesh
        table.receiveShadow = true;
        this.turntable.add(table);
        
        // Table Stand
        const standGeo = new THREE.CylinderGeometry(0.1, 0.2, 1, 16);
        const stand = new THREE.Mesh(standGeo, tableMat);
        stand.position.y = -0.55;
        this.turntable.add(stand);
    }

    createSphere() {
        if (this.targetMesh) {
            this.turntable.remove(this.targetMesh);
            this.targetMesh.geometry.dispose();
            this.targetMesh.material.dispose();
        }

        // Use a relatively dense sphere for sculpting
        // Increased to 128 to support smaller, more detailed brushes
        const geometry = new THREE.SphereGeometry(0.4, 128, 128); 
        const material = new THREE.MeshStandardMaterial({
            color: 0xcc8855, // Clay color
            roughness: 0.6,
            metalness: 0.1,
            flatShading: false,
            wireframe: this.tools.wireframe,
            side: THREE.DoubleSide // Prevents "holes" from backface culling when mesh folds
        });

        this.targetMesh = new THREE.Mesh(geometry, material);
        this.targetMesh.castShadow = true;
        this.targetMesh.receiveShadow = true;
        this.targetMesh.name = "SculptTarget";
        
        this.turntable.add(this.targetMesh);
        this.sculptEngine.setMesh(this.targetMesh);
    }
    
    setTool(toolName) {
        this.tools.current = toolName;
        document.querySelectorAll('.tool-btn').forEach(b => {
            if (b.dataset.tool === toolName) b.classList.add('active');
            else b.classList.remove('active');
        });
    }

    setupUI() {
        // Tools
        document.querySelectorAll('.tool-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                this.setTool(e.target.dataset.tool);
            });
        });

        // Sliders
        document.getElementById('size-slider').addEventListener('input', (e) => {
            this.tools.radius = parseFloat(e.target.value);
        });
        document.getElementById('intensity-slider').addEventListener('input', (e) => {
            this.tools.intensity = parseFloat(e.target.value);
        });

        // Scene Controls
        document.getElementById('reset-btn').addEventListener('click', () => this.createSphere());
        
        document.getElementById('undo-btn').addEventListener('click', () => {
            this.sculptEngine.undo();
            this.playSquish(); // Audio feedback
        });

        document.getElementById('redo-btn').addEventListener('click', () => {
            this.sculptEngine.redo();
            this.playSquish();
        });
        
        document.getElementById('toggle-spin').addEventListener('click', () => {
            this.tools.isSpinning = !this.tools.isSpinning;
        });

        document.getElementById('wireframe-toggle').addEventListener('change', (e) => {
            this.tools.wireframe = e.target.checked;
            if(this.targetMesh) this.targetMesh.material.wireframe = this.tools.wireframe;
        });

        // Import
        const fileInput = document.getElementById('file-input');
        document.getElementById('import-btn').addEventListener('click', () => fileInput.click());
        
        fileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;
            
            const url = URL.createObjectURL(file);
            const ext = file.name.split('.').pop().toLowerCase();
            
            if (ext === 'obj') {
                new OBJLoader().load(url, (obj) => this.handleImport(obj));
            } else if (ext === 'glb' || ext === 'gltf') {
                new GLTFLoader().load(url, (gltf) => this.handleImport(gltf.scene));
            }
        });

        // Export
        document.getElementById('export-btn').addEventListener('click', () => {
             const exporter = new OBJExporter();
             const result = exporter.parse(this.targetMesh);
             const blob = new Blob([result], { type: 'text/plain' });
             const link = document.createElement('a');
             link.href = URL.createObjectURL(blob);
             link.download = 'sculpture.obj';
             link.click();
        });
    }

    handleImport(object) {
        // Find the first mesh in the group
        let mesh = null;
        object.traverse((child) => {
            if (child.isMesh && !mesh) mesh = child;
        });

        if (mesh) {
            if (this.targetMesh) {
                this.turntable.remove(this.targetMesh);
            }
            
            // Normalize size
            mesh.geometry.computeBoundingBox();
            const box = mesh.geometry.boundingBox;
            const size = new THREE.Vector3();
            box.getSize(size);
            const maxDim = Math.max(size.x, size.y, size.z);
            const scale = 0.8 / maxDim; // Fit within 0.8 units
            
            mesh.scale.set(scale, scale, scale);
            mesh.position.set(0, 0, 0); // Center it
            
            // Center geometry
            mesh.geometry.center();

            // Clone material props to standard
            mesh.material = new THREE.MeshStandardMaterial({
                color: 0xcc8855,
                roughness: 0.6,
                metalness: 0.1,
                wireframe: this.tools.wireframe,
                side: THREE.DoubleSide
            });
            
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            this.targetMesh = mesh;
            this.turntable.add(this.targetMesh);
            this.sculptEngine.setMesh(this.targetMesh);
        }
    }

    onWindowResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
    }

    render() {
        // Spin Logic
        if (this.tools.isSpinning) {
            this.turntable.rotation.y += 0.005;
        }

        // Raycasting & Sculpting
        if (this.targetMesh) {
            const intersection = this.inputManager.getIntersection(this.targetMesh);
            
            if (intersection) {
                // Update cursor
                this.cursorMesh.visible = true;
                this.cursorMesh.position.copy(intersection.point);
                
                // Align cursor to surface normal
                const lookAtPos = new THREE.Vector3().copy(intersection.point).add(intersection.normal);
                this.cursorMesh.lookAt(lookAtPos);
                
                // Scale cursor
                const s = this.tools.radius; 
                this.cursorMesh.scale.set(s, s, s);

                // Handle Input
                if (intersection.isPressed) {
                    if (!this.isSculpting) {
                        this.isSculpting = true;
                        this.sculptEngine.startStroke();
                    }

                    this.sculptEngine.sculpt(intersection.point, intersection.normal, {
                        tool: this.tools.current,
                        radius: this.tools.radius,
                        intensity: this.tools.intensity
                    });

                    // Play sound with throttle
                    const now = Date.now();
                    if (!this.lastSoundTime || now - this.lastSoundTime > 80) {
                        this.playSquish();
                        this.lastSoundTime = now;
                    }
                } else {
                    if (this.isSculpting) {
                        this.isSculpting = false;
                        this.sculptEngine.endStroke();
                    }
                }
            } else {
                this.cursorMesh.visible = false;
                if (this.isSculpting) {
                    this.isSculpting = false;
                    this.sculptEngine.endStroke();
                }
            }
        }

        this.renderer.render(this.scene, this.camera);
    }
}

try {
    new App();
} catch (e) {
    console.error("Critical Failure:", e);
    const alert = document.createElement('div');
    alert.style.cssText = "position:absolute; top:50%; left:50%; transform:translate(-50%,-50%); background:rgba(50,0,0,0.9); color:white; padding:20px; font-family:sans-serif; text-align:center; border-radius:8px; border:1px solid red;";
    alert.innerHTML = `<strong>Error Loading 3D Engine</strong><br><small>${e.message}</small>`;
    document.body.appendChild(alert);
}

